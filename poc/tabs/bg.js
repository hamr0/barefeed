// THROWAWAY. The runner lives here; test.html only shows it. One writer of the owned-tab set: own() / disown().
// Results hold counts, timings and host names only. Story links are held in memory for the article step and never leave this file.
const WAYS = { A: 'A front', B: 'B background', C: 'C own window' };
const LOAD_CAP = 20000, SETTLE = 2500, POOL = 3, ARTICLES = 3;
// every way is asked for the same number of posts, with the same time to get them
const TARGET = 25, SCROLL_CAP = 30000, READ_CAP = 90000;
// one script call into a tab: it waits for the page's main thread, which a heavy page can keep busy for many seconds
const STEP_CAP = 20000;
const ONCE = /(^|\.)(reddit\.com|x\.com|twitter\.com|youtube\.com)$/;   // opened once per way, and no article step

const owned = new Set();
let rows = [], totals = blank(), running = false, stopped = false, port = null, home = null;
function blank() { return { seconds: 0, maxOpen: 0, opened: 0, closed: 0, note: '' }; }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const named = (name) => Object.assign(new Error(name), { name });
const within = (p, ms) => Promise.race([p, sleep(ms).then(() => { throw named('TimeCap'); })]);
// a failure in fixed words and an error name, never a message (it may carry page text)
const failure = (step, e) => `${step}: ${e && e.name === 'TimeCap' ? 'time cap' : `error ${(e && e.name) || 'Error'}`}`;
const send = () => { try { if (port) port.postMessage({ rows, totals, running }); } catch { /* the page is gone */ } };

function own(id) { owned.add(id); totals.opened++; totals.maxOpen = Math.max(totals.maxOpen, owned.size); }
function disown(id) { if (!owned.delete(id)) return false; totals.closed++; return true; }
// Only ids in `owned` are ever closed. A window of ours goes away by itself with its one tab, so windows are never removed
// (a tab somebody else put in it stays).
async function closeTab(id) { if (disown(id)) await browser.tabs.remove(id).catch(() => {}); }
browser.tabs.onRemoved.addListener((id) => { if (disown(id)) send(); });

async function stop() {
  if (!running) return;
  stopped = true;
  totals.note = 'stopped';
  await Promise.all([...owned].map(closeTab));
  send();
}

// Way C: one window per tab, the size of the front one (a narrower window gets another page layout, and the ways would not compare).
// Firefox has no unfocused window create ("focused: false" is accepted and ignored), so it takes focus.
async function openTab(way, url) {
  let tab;
  if (way === 'C') {
    const { width, height } = await browser.windows.get(home.windowId);
    tab = (await browser.windows.create({ url, width, height })).tabs[0];
  }
  else tab = await browser.tabs.create({ url, active: way === 'A', windowId: home.windowId });
  own(tab.id);
  if (stopped) { await closeTab(tab.id); return null; }
  browser.tabs.update(tab.id, { muted: true }).catch(() => {});
  return tab;
}

async function waitLoad(id) {
  const t0 = Date.now();
  while (!stopped && owned.has(id) && Date.now() - t0 < LOAD_CAP) {
    const t = await browser.tabs.get(id).catch(() => null);
    if (t && t.status === 'complete' && /^https?:/.test(t.url || '')) return 'loaded';
    await sleep(250);
  }
  return 'timed out';
}

// ---- functions run inside the tab (self-contained: they are sent as source) ----
// Starts the read and returns at once; progress sits in globalThis.__tt so a read that never finishes can still be reported.
function startRead(isArticle, want, scrollCap) {
  const tt = (globalThis.__tt = { stage: 'probing', done: false, blocked: 0, vis0: document.visibilityState, notVisible: document.visibilityState !== 'visible' });
  tt.watch = () => { if (document.visibilityState !== 'visible') tt.notVisible = true; };
  document.addEventListener('visibilitychange', tt.watch);
  const since = (t) => Math.round((performance.now() - t) / 100) / 10;
  // read-only: the reader may press a page's "Show more" button. Script-made clicks are cancelled here while the read runs.
  tt.block = (e) => { if (!e.isTrusted) { e.preventDefault(); e.stopImmediatePropagation(); tt.blocked++; } };
  window.addEventListener('click', tt.block, true);
  (async () => {
    const wait = (arm, ms) => new Promise((r) => { const t = setTimeout(() => r(false), ms); arm(() => { clearTimeout(t); r(true); }); });
    const s0 = performance.now();
    await new Promise((r) => setTimeout(r, 25));
    tt.timer = Math.round(performance.now() - s0);                                      // what a 25 ms sleep really takes here
    tt.frames = await wait((ok) => requestAnimationFrame(ok), 1500);                     // does the page get drawn
    let io;
    tt.observer = await wait((ok) => { io = new IntersectionObserver(ok); io.observe(document.documentElement); }, 1500);
    io.disconnect();
    tt.stage = 'first reading';
    let t = performance.now();
    await globalThis.__barefeed.run({ autoFill: false, settleMs: 500, target: want });
    const h = globalThis.__barefeedLayer;
    tt.first = h.state.posts.length;
    tt.firstSeconds = since(t);
    const s = h.state, short = () => s.posts.length < want;
    if (!isArticle && s.mode === 'page' && !s.single && short()) { tt.stage = 'scrolling'; t = performance.now(); await h.loadMore({ want: want - s.posts.length, cap: scrollCap, settle: 500 }); tt.scrollSeconds = since(t); }
    // why it stopped, in fixed words (the reader's own note says which)
    const note = s.loadNote || '';
    if (!isArticle) tt.why = !short() ? 'target reached' : s.single ? 'single article' : s.mode === 'feed' ? 'site feed, no scrolling'
      : note.includes('nothing new') ? 'nothing more' : note.includes('time cap') ? 'time cap' : note.includes('failed:') ? 'reading error' : 'nothing read';
    tt.stage = 'finished';
    tt.done = true;
  })().catch((e) => { tt.error = (e && e.name) || 'Error'; tt.done = true; });
}

// What the reader holds now: numbers and fixed words. `links` is for the article step only.
function collect() {
  const tt = globalThis.__tt, h = globalThis.__barefeedLayer, s = h && h.state;
  if (!tt) return null;
  const posts = (s && s.posts) || [];
  const textOf = (b) => (b.items ? b.items.flat().map(textOf).join('') : b.quote ? b.quote.map(textOf).join('') : b.table ? b.table.flat().map((c) => c.text).join('') : b.text || '');
  const chars = (p) => (p.text || (p.blocks || []).map(textOf).join('')).length;
  const host = location.hostname.replace(/^www\./, '');
  const same = (u) => { try { const x = new URL(u); const k = x.hostname.replace(/^www\./, ''); return /^https?:$/.test(x.protocol) && (k === host || k.endsWith('.' + host)) && x.pathname.length > 1 && x.href.split('#')[0] !== location.href.split('#')[0]; } catch { return false; } };
  const title = document.title.toLowerCase();
  const password = !!document.querySelector('input[type="password"]');
  const botWords = /just a moment|verify (you|that you)|are you (a )?(human|robot)|access denied|attention required|captcha|unusual traffic/.test(title);
  const loginWords = /\b(log ?in|sign ?in)\b/.test(title);
  const hints = [];
  if (posts.length < 3 && password) hints.push('login? (under 3 posts + password field)');
  if (posts.length < 3 && loginWords) hints.push('login? (under 3 posts + login word in title)');
  if (botWords) hints.push('bot check? (words in title)');
  return {
    done: tt.done, stage: tt.stage, error: tt.error || (tt.done && s && !s.page ? 'inside the reader' : ''), why: tt.why, timer: tt.timer, frames: tt.frames, observer: tt.observer, blocked: tt.blocked,
    vis0: tt.vis0, vis1: document.visibilityState, notVisible: tt.notVisible, firstSeconds: tt.firstSeconds, scrollSeconds: tt.scrollSeconds,
    posts: posts.length, added: tt.first == null ? null : posts.length - tt.first,
    text: posts.filter((p) => chars(p) > 0).length, link: posts.filter((p) => p.link).length,
    pic: posts.filter((p) => (p.images || []).length || (p.videos || []).length).length,
    how: !s || !s.stats ? '' : `${s.mode === 'feed' ? 'RSS feed' : 'route ' + s.stats.route.id}${s.single ? ', single article' : ''}${s.check ? (s.check.ok ? ', check ok' : ', check FAILED') : ''}`,
    checkOk: !!(s && s.check && s.check.ok), checkFailed: s && s.check && !s.check.ok ? s.check.problems.join('; ') : '',   // fixed words and numbers
    single: !!(s && s.single), chars: posts.length ? chars(posts[0]) : 0, hints: hints.join('; '),
    own: posts.filter((p) => p.link_kind === 'post').length,
    // permalinks first; on news fronts the reader often files the headline link as an 'author' link, so those come next
    links: [...new Set([...posts.filter((p) => p.link_kind === 'post'), ...posts.filter((p) => p.link_kind !== 'post')].filter((p) => same(p.link)).map((p) => (p.link_kind === 'post' ? '' : '?') + p.link.split('#')[0]))],
  };
}
function cleanup() {
  if (globalThis.__tt) { window.removeEventListener('click', globalThis.__tt.block, true); document.removeEventListener('visibilitychange', globalThis.__tt.watch); }
  if (globalThis.__barefeedLayer) globalThis.__barefeedLayer.close();
}

const inTab = async (id, what) => {
  const res = await within(browser.scripting.executeScript({ target: { tabId: id }, injectImmediately: true, ...what }), STEP_CAP);
  if (res[0] && res[0].error) throw named(res[0].error.name || 'Error');
  return res[0] && res[0].result;
};

// at.step = the step under way, for the row when it fails
async function read(id, isArticle, at) {
  at.step = 'first script';
  await inTab(id, { func: () => { globalThis.__bfNoAuto = true; } });
  at.step = 'putting the reader in';
  await inTab(id, { files: ['barefeed.js'] });
  at.step = 'starting';
  await inTab(id, { func: startRead, args: [isArticle, TARGET, SCROLL_CAP] });
  at.step = 'reading';
  const t0 = Date.now();
  let got = null, last = null;
  while (!stopped && owned.has(id)) {
    await sleep(500);
    got = await inTab(id, { func: collect }).catch((e) => { last = e; return got; });
    if ((got && got.done) || Date.now() - t0 > READ_CAP) break;
  }
  await inTab(id, { func: cleanup }).catch(() => {});
  if (!got && !stopped) throw last || named('TimeCap');
  return got;
}

// one tab, one row; the tab is closed whatever happens
async function visit(way, url, kind, about = '', n) {
  if (stopped) return null;
  const row = { host: new URL(url).hostname.replace(/^www\./, ''), n, kind, way: WAYS[way], load: 'opening' };
  rows.push(row); send();
  const t0 = Date.now();
  let tab = null, got = null;
  const at = { step: 'loading' };
  try {
    tab = await openTab(way, url);
    if (!tab) throw named('Stopped');
    row.load = await waitLoad(tab.id);
    send();
    if (!stopped) await sleep(SETTLE);
    if (!stopped) got = await read(tab.id, kind !== 'site', at);
    if (got) {
      const { links, done, stage, error, why, vis0, vis1, notVisible, chars, single, ...counts } = got;
      const flipped = vis0 !== vis1 ? `${vis0} > ${vis1}` : notVisible && vis0 === 'visible' ? 'visible, hidden in between' : vis0;
      Object.assign(row, counts, { visibility: flipped, single, finished: done && !error, stopped: done ? why : 'time cap' });
      if (error) row.failed = `reading: error ${error}`;
      else if (!done) row.failed = `reading: time cap (at: ${stage})`;
      if (kind !== 'site') Object.assign(row, { chars, article: single ? 'yes' : 'no' });
      // a front tab nobody was looking at does not measure the front
      if (way === 'A' && notVisible) row.valid = 'not valid: hidden';
      if (way === 'C' && notVisible) about = [about, 'the window was not visible for the whole read'].filter(Boolean).join('; ');
    }
  } catch (e) {
    row.failed = failure(at.step, e);
    if (row.load === 'opening') row.load = 'error';
  }
  if (row.failed && row.load === 'timed out' && at.step !== 'loading') row.failed = `loading: time cap, then ${row.failed}`;
  if (stopped) row.note = 'stopped';
  else if (tab && !owned.has(tab.id)) row.note = 'tab was closed during the read';
  if (tab) await closeTab(tab.id);
  if (about) row.note = row.note ? `${row.note}; ${about}` : about;
  row.seconds = Math.round((Date.now() - t0) / 100) / 10;
  send();
  return got;
}

async function pool(jobs, size) {
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (!stopped && next < jobs.length) await jobs[next++](); }));
}

const front = async () => { if (!stopped) await browser.tabs.update(home.id, { active: true }).catch(() => {}); };

async function start(lines, from) {
  if (running) return;
  if (!(await browser.permissions.contains({ origins: ['<all_urls>'] }))) {
    rows = []; totals = blank(); totals.note = 'no access to websites: press "Give access" first';
    return send();
  }
  const seen = new Set(), urls = [];
  for (const line of lines) {
    let u;
    try { u = new URL(line.trim()); } catch { continue; }
    const host = u.hostname.replace(/^www\./, '');
    const key = ONCE.test(host) ? host.match(ONCE)[2] : u.href;
    if (!/^https?:$/.test(u.protocol) || seen.has(key)) continue;
    seen.add(key);
    urls.push(u.href);
  }
  running = true; stopped = false; home = from; rows = []; totals = blank();
  const t0 = Date.now(), tick = setInterval(() => { totals.seconds = Math.round((Date.now() - t0) / 1000); send(); }, 1000);
  send();
  try {
    for (const [n, u] of urls.entries()) {
      const got = await visit('A', u, 'site', '', n);
      await front();
      if (!got || !got.notVisible || stopped) continue;
      await visit('A', u, 'site', 'repeat: the first front read was hidden', n);
      await front();
    }
    // story links per article site: from the C reading when it has any, else from B
    const stories = new Map();
    const sitePass = (way) => pool(urls.map((u, n) => async () => {
      const got = await visit(way, u, 'site', '', n);
      if (!ONCE.test(new URL(u).hostname) && (!stories.has(u) || (got && got.links.length))) stories.set(u, { way, links: got ? got.links.slice(0, ARTICLES) : [] });
    }), POOL);
    await front();
    await sitePass('B');
    await sitePass('C');
    const jobs = [];
    for (const [u, { way, links }] of stories) {
      if (!links.length) rows.push({ host: new URL(u).hostname.replace(/^www\./, ''), kind: 'article', way: WAYS.C, note: 'no story link on the same site in the B or C reading' });
      // a leading '?' marks a link the reader did not file as the post's own: it may be an author page, not the story
      links.forEach((l, i) => jobs.push(() => visit('C', l.replace(/^\?/, ''), `article ${i + 1}`, [`link from the ${way} reading`, l.startsWith('?') ? 'may not be the story (reader filed it as not the post link)' : ''].filter(Boolean).join('; '))));
    }
    await pool(jobs, POOL);
  } catch (e) {
    totals.note = 'run failed: ' + String((e && e.name) || 'error');
  }
  await Promise.all([...owned].map(closeTab));
  clearInterval(tick);
  totals.seconds = Math.round((Date.now() - t0) / 1000);
  if (!totals.note) totals.note = 'finished';
  running = false;
  send();
}

// The page holds a port open and pings it, which keeps this event page from being suspended. The page closing, reloading or
// navigating drops the port, which stops the run and closes our tabs.
browser.runtime.onConnect.addListener((p) => {
  port = p;
  p.onMessage.addListener((m) => { if (m.cmd === 'start') { port = p; start(m.urls, p.sender.tab); } if (m.cmd === 'stop') stop(); });
  p.onDisconnect.addListener(() => { if (port === p) { port = null; stop(); } });
  send();
});
browser.action.onClicked.addListener(() => browser.tabs.create({ url: 'test.html' }));
