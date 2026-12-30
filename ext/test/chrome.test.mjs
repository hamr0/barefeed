// The Chrome build: the folder pack.mjs writes (here a temporary one, never ext/out/chrome/, which may be loaded), then that folder loaded as an extension into headless
// Chromium and used on invented pages served from this machine. The DevTools Extensions domain loads it and presses its toolbar
// button, so activeTab is granted as by a person's click: reading is tried with no site permission, following with it given.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CHROMIUM, skipChromium } from './page.mjs';

const EXT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-crx-out-'));
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));
const OUT = path.join(TMP, 'chrome');
const pack = (to = OUT) => execFileSync(process.execPath, [path.join(EXT, 'pack.mjs'), 'chrome', to], { stdio: 'pipe' });
const files = () => fs.readdirSync(OUT, { recursive: true }).filter((f) => fs.statSync(path.join(OUT, f)).isFile()).sort();
const hashes = () => files().map((f) => `${f} ${crypto.createHash('sha256').update(fs.readFileSync(path.join(OUT, f))).digest('hex')}`);
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('chrome build: the manifest, every file it and the pages load, nothing private, the same files every time', () => {
  pack();
  const first = hashes();
  fs.writeFileSync(path.join(OUT, 'left-over.js'), '');
  pack();
  assert.deepEqual(hashes(), first);
  const other = path.join(TMP, 'other');   // a folder that is not ours is not emptied
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'keep.txt'), '');
  assert.throws(() => pack(other), /holds something else/);
  assert.deepEqual(fs.readdirSync(other), ['keep.txt']);
  const ours = json(path.join(EXT, 'manifest.json')), m = json(path.join(OUT, 'manifest.json'));
  for (const k of ['manifest_version', 'name', 'version', 'description', 'icons', 'permissions', 'optional_host_permissions', 'options_ui']) assert.deepEqual(m[k], ours[k], k);
  for (const k of ['browser_specific_settings', 'page_action', 'host_permissions']) assert.equal(m[k], undefined, k);
  assert.equal(m.minimum_chrome_version, '148');
  assert.deepEqual(m.background, { service_worker: 'bg.js', type: 'module' });
  assert.equal(m.action.default_area, undefined);
  assert.deepEqual(m.commands, { 'read-page': ours.commands._execute_page_action });
  const have = files();
  for (const f of have) assert.doesNotMatch(f, /^(test|out|node_modules|vendor|layer)\/|fixtures|\.test\.|^(pack|build|bundle)\.mjs$/, f);
  const named = [m.background.service_worker, m.action.default_popup, m.options_ui.page, ...Object.values(m.icons), ...Object.values(m.action.default_icon), 'dist/barefeed.js'];
  for (const f of have.filter((f) => /\.(m?js|html)$/.test(f) && !f.startsWith('dist/'))) {
    const text = fs.readFileSync(path.join(OUT, f), 'utf8');
    const links = f.endsWith('.html') ? /\b(?:src|href)="([^"#?:]+)/g : /(?:\bfrom\s*|\bimport\(\s*)'(\.[^']+)'/g;
    for (const [, to] of text.matchAll(links)) named.push(path.posix.join(path.posix.dirname(f), to));
  }
  for (const f of named) assert.ok(have.includes(f), `missing: ${f}`);
  for (const f of have.filter((f) => f !== 'manifest.json' && !['LICENSE', 'NOTICE'].includes(f))) assert.deepEqual(fs.readFileSync(path.join(OUT, f)), fs.readFileSync(path.join(EXT, f)), f);
});

// ---- the loaded extension ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 30000) {
  for (const t = Date.now(); ;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t > ms) throw new Error(`timed out: ${what}`);
    await sleep(200);
  }
}
const card = (i) => `<div class="card"><h3><a href="/n/${i}">Headline number ${i} about a story that matters</a></h3><p>A summary sentence for story ${i} of the day.</p></div>`;
const list = (from, more = '') => `<!doctype html><html><head><title>Invented list</title></head><body><main>${Array.from({ length: 8 }, (_, i) => card(from + i)).join('')}</main>${more}</body></html>`;
const PARA = 'The town council met on a quiet evening and spent most of it on the bridge, which has been closed since the spring floods. ';
const NOTHING = '<!doctype html><html><head><title>Invented list</title></head><body><p>Nothing yet.</p></body></html>';
const PAGES = {
  '/list': list(0, '<a href="/list2">Next page</a>'),
  '/list2': list(8),
  '/long': `<!doctype html><html><head><title>Invented list</title></head><body><main>${Array.from({ length: 40 }, (_, i) => card(i)).join('')}</main></body></html>`,
  '/once': list(0),
  // eight cards, and eight more each time the end of the list comes on screen
  '/lazy': list(0, `<div id="end" style="height:40px"></div><script>const card = ${card}; let n = 8; new IntersectionObserver((seen) => { if (seen[0].isIntersecting && n < 48) for (let i = 0; i < 8; i++) document.querySelector('main').insertAdjacentHTML('beforeend', card(n++)); }).observe(document.getElementById('end'));</script>`),
  '/article': `<!doctype html><html><head><title>The bridge stays closed</title></head><body><article><h1>The bridge stays closed</h1>${Array.from({ length: 8 }, (_, i) => `<p>Part ${i + 1}. ${PARA.repeat(3)}</p>`).join('')}</article></body></html>`,
};

// A browser of its own for the suite that calls this, with the built extension loaded and the invented pages served. With
// `sites`, a copy whose manifest is given the site permission at install: DevTools cannot answer the permission prompt.
function loaded({ sites = false } = {}) {
  let dir, proc, server, id;
  const b = { served: {} };   // worker and origin are set before the first test
  const errors = [];   // uncaught errors and console errors or warnings of the worker, the popup and the pages
  const waiting = new Map(), sessions = new Map();
  let n = 0, rest = '';
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => {
    waiting.set(++n, (m) => (m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result)));
    proc.stdio[3].write(JSON.stringify({ id: n, method, params, sessionId }) + '\0');
  });
  function received(m) {
    if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); return; }
    if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }, m.sessionId);   // "Clear counts?"
    const who = sessions.get(m.sessionId);
    if (m.method === 'Runtime.exceptionThrown') errors.push(`${who}: ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(m.params.type)) errors.push(`${who}: ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
  }
  const targets = async () => (await send('Target.getTargets', { filter: [{}] })).targetInfos;
  async function attach(targetId, who) {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    sessions.set(sessionId, who);
    await send('Runtime.enable', {}, sessionId);
    const value = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
      if (r.exceptionDetails) throw new Error(`${who}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
      return r.result.value;
    };
    return { sessionId, targetId, value };
  }

  async function open(url) {
    const { targetId } = await send('Target.createTarget', { url });
    const page = await attach(targetId, url);
    await until(`${url} to load`, () => page.value(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`));
    await send('Target.activateTarget', { targetId });
    page.tab = await b.worker.value(`browser.tabs.query({ active: true, currentWindow: true }).then(([t]) => t.id)`);
    return page;
  }
  // the toolbar button, pressed on the tab that shows `page`; the popup it opens
  async function popup(page) {
    const tabs = (await send('Target.getTargets', { filter: [{ type: 'tab' }] })).targetInfos;
    const url = await page.value('location.href');
    await send('Extensions.triggerAction', { id, targetId: tabs.find((t) => t.url === url).targetId });
    const found = await until('the popup', async () => (await targets()).find((t) => t.url === `chrome-extension://${id}/popup/popup.html`));
    const pop = await attach(found.targetId, 'popup');
    // drawn, and done asking whether the page can be read
    await until('the popup to be ready', () => pop.value(`(() => { const b = document.getElementById('read'); return !!b && (!b.disabled || !!b.title); })()`));
    return pop;
  }
  const popupGone = () => until('the popup to close', async () => !(await targets()).some((t) => t.url.endsWith('/popup/popup.html')));
  async function popupClick(page, button) {
    const pop = await popup(page);
    await pop.value(`document.getElementById('${button}').click()`).catch(() => {});   // it may close before it answers
    await popupGone();
  }
  const popupRead = (page) => popupClick(page, 'read');
  // one of our own pages once it is there, attached
  async function ours(name) {
    const found = await until(name, async () => (await targets()).find((t) => t.type === 'page' && t.url.startsWith(`chrome-extension://${id}/${name}`)), 15000);
    return attach(found.targetId, name);
  }
  // the command is fired in the background: a key sent over DevTools does not reliably reach a command in headless mode
  const shortcut = (page) => b.worker.value(`browser.tabs.get(${page.tab}).then((tab) => chrome.commands.onCommand.dispatch('read-page', tab))`);

  const LAYER = `document.getElementById('barefeed-layer')?.shadowRoot`;
  const read = (page) => until('the reading', () => page.value(`(() => { const r = ${LAYER}, p = r?.querySelector('.pill')?.textContent; return p && p !== 'Reading…' ? { pill: p, posts: [...r.querySelectorAll('article')].map((a) => a.textContent) } : null; })()`));
  const closed = (page) => until('the layer to close', () => page.value(`!document.getElementById('barefeed-layer')`), 10000);
  const escape = async (page) => {
    for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, page.sessionId);
  };
  async function click(page, expression) {
    const at = await page.value(`(() => { const r = ${expression}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...at }, page.sessionId);
  }
  const closeButton = `[...${LAYER}.querySelectorAll('button')].find((b) => b.textContent === 'Close (Esc)')`;

  before(async () => {
    const folder = sites ? path.join(TMP, 'sites') : OUT;
    pack(folder);
    if (sites) fs.writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({ ...json(path.join(folder, 'manifest.json')), host_permissions: ['http://*/*', 'https://*/*'] }));
    server = http.createServer((q, r) => {
      const n = (b.served[q.url] = (b.served[q.url] || 0) + 1);
      const page = q.url === '/once' && n > 1 ? NOTHING : PAGES[q.url];
      r.writeHead(page ? 200 : 204, { 'content-type': 'text/html; charset=utf-8' });
      r.end(page || '');
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    b.origin = `http://127.0.0.1:${server.address().port}`;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-crx-'));
    proc = spawn(CHROMIUM, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--window-size=1280,1000', '--remote-debugging-pipe',
      '--enable-unsafe-extension-debugging', '--user-data-dir=' + dir, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    proc.stdio[4].setEncoding('utf8').on('data', (d) => {
      const parts = (rest + d).split('\0');
      rest = parts.pop();
      for (const p of parts) received(JSON.parse(p));
    });
    ({ id } = await send('Extensions.loadUnpacked', { path: folder }));
    const found = await until('the background to start', async () => (await targets()).find((t) => t.type === 'service_worker' && t.url === `chrome-extension://${id}/bg.js`), 10000);
    b.worker = await attach(found.targetId, 'background');
    // the target is there before its script has run
    await until('the background to listen', () => b.worker.value(`typeof browser === 'object' && browser.runtime.onMessage.hasListeners()`), 10000);
  }, { timeout: 60000 });

  after(async () => {
    if (proc) {
      const gone = proc.exitCode !== null || proc.signalCode !== null ? null : new Promise((r) => proc.once('close', r));
      proc.kill(); await gone;
    }
    server?.closeAllConnections(); server?.close();
    if (dir) try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* left in the temp directory */ }
  });

  return Object.assign(b, { send, targets, attach, open, popup, popupGone, popupClick, popupRead, ours, shortcut, read, closed, escape, click, errors, LAYER, closeButton });
}

describe('chrome: the loaded extension', { skip: skipChromium, timeout: 240000 }, () => {
  const b = loaded();
  const { open, popup, popupGone, popupRead, shortcut, read, closed, escape, click, errors, LAYER, closeButton } = b;

  test('the background starts, and the shortcut is Alt+Shift+U', async () => {
    assert.equal(await b.worker.value('browser.runtime.onMessage.hasListeners() && browser.commands.onCommand.hasListeners()'), true);
    assert.deepEqual(await b.worker.value(`browser.commands.getAll().then((all) => all.filter((c) => c.name === 'read-page').map((c) => c.shortcut))`), ['Alt+Shift+U']);
  });

  test('a list: the popup reads it, Load more brings the next page, a second press and Esc and Close each close', async () => {
    const page = await open(`${b.origin}/list`);
    await popupRead(page);
    const first = await read(page);
    assert.equal(first.pill, 'Page');
    assert.equal(first.posts.length, 8);
    for (const [i, text] of first.posts.entries()) assert.match(text, new RegExp(`Headline number ${i} `));
    await until('the count to be stored', () => b.worker.value(`browser.storage.local.get('stats').then((s) => Object.values(s.stats?.months || {}).some((m) => m['127.0.0.1']?.posts === 8))`), 5000);
    await click(page, `${LAYER}.querySelector('.more')`);
    await until('the next page', () => page.value(`${LAYER}.querySelectorAll('article').length === 16`));
    await popupRead(page);
    await closed(page);
    await popupRead(page);
    await read(page);
    await escape(page);
    await closed(page);
    await popupRead(page);
    await read(page);
    await click(page, closeButton);
    await closed(page);
  });

  test('an article: read as one; the shortcut command opens and closes it', async () => {
    const page = await open(`${b.origin}/article`);
    await (await popup(page)).value('window.close()').catch(() => {});   // the button's press alone grants activeTab
    await popupGone();
    await shortcut(page);
    const got = await read(page);
    assert.deepEqual([got.pill, got.posts.length], ['Article', 1]);
    assert.match(got.posts[0], /Part 1\..*Part 8\./s);
    await shortcut(page);
    await closed(page);
  });

  test('a page the browser protects: Read is greyed out, and the shortcut badges N/A', async () => {
    const page = await open('chrome://version/');
    const pop = await popup(page);
    assert.deepEqual(await pop.value(`[document.getElementById('read').disabled, document.getElementById('read').title]`), [true, 'This page cannot be read']);
    await pop.value('window.close()').catch(() => {});
    await popupGone();
    await shortcut(page);
    await until('the badge', () => b.worker.value(`browser.action.getBadgeText({ tabId: ${page.tab} }).then((t) => t === 'N/A')`), 5000);
  });

  test('no error in the background, the popup or a page', () => { assert.deepEqual(errors, []); });
});

describe('chrome: following and the Dashboard', { skip: skipChromium, timeout: 300000 }, () => {
  const b = loaded({ sites: true });
  const { open, popup, popupGone, popupClick, popupRead, ours, read, click, targets, send, errors, LAYER } = b;
  const followed = () => b.worker.value(`browser.storage.local.get('follows').then((s) => (s.follows?.pages || []).map((p) => [new URL(p.url).pathname, p.way]))`);
  const tabsOn = async (url) => (await targets()).filter((t) => t.type === 'page' && t.url === url).length;
  // read the page, press + in the layer; the Follow tab it opens
  async function plus(path) {
    const page = await open(b.origin + path);
    await popupRead(page);
    await read(page);
    await until('the + button', () => page.value(`(() => { const p = ${LAYER}.querySelector('.follow'); return !p.hidden && !p.disabled && p.getAttribute('aria-disabled') !== 'true'; })()`));
    await click(page, `${LAYER}.querySelector('.follow')`);
    return { page, tab: await ours('following/follow.html') };
  }
  const verdict = (tab) => until('the check', () => tab.value(`(() => { const t = document.getElementById('title').textContent; return /^(Added|Not added)$/.test(t) ? [t, document.getElementById('say').textContent] : null; })()`), 120000);
  const followGone = () => until('the Follow tab to close', async () => !(await targets()).some((t) => t.url.includes('/following/follow.html')), 15000);

  for (const [what, path, way] of [['a list that grows only when its end comes on screen is followed by way of a window', '/lazy', 'window'], ['a long list is followed by way of a tab', '/long', 'tab']]) {
    test(`+: ${what}`, async () => {
      const { tab } = await plus(path);
      assert.deepEqual(await verdict(tab), ['Added', 'You now follow 127.0.0.1.']);
      assert.deepEqual((await followed()).filter(([p]) => p === path), [[path, way]]);
      await followGone();
      assert.equal(await tabsOn(b.origin + path), 1, 'only the tab that was read is left');
    });
  }

  test('+: closing the Follow tab midway closes what was opened and adds nothing', async () => {
    const before = await followed();
    const { tab } = await plus('/once');   // the page shows nothing from the second time on: the check keeps trying
    await until('the check to open the page', async () => (await tabsOn(`${b.origin}/once`)) === 2);
    await send('Target.closeTarget', { targetId: tab.targetId });
    await until('the check to close its tab', async () => (await tabsOn(`${b.origin}/once`)) === 1, 10000);
    await sleep(1000);
    assert.deepEqual([await followed(), await tabsOn(`${b.origin}/once`)], [before, 1]);
  });

  test('the Dashboard: opened once, shows the counts and the followed pages, Unfollow and Clear work', async () => {
    const page = await open(`${b.origin}/long`);
    await popupClick(page, 'dashboard');
    const dash = await ours('dashboard/dashboard.html');
    const shown = () => dash.value(`[[...document.querySelectorAll('#follows .address')].map((a) => a.textContent.replace(/^[^/]*\\/\\//, '').replace(/^[^/]*/, '')), [...document.querySelectorAll('#counts h4')].map((h) => h.textContent), Object.fromEntries([...document.querySelectorAll('#totals div')].map((d) => [d.querySelector('dt').textContent, d.querySelector('dd').textContent]))]`);
    const [list, sites, totals] = await until('the Dashboard', async () => { const s = await shown(); return s[0].length === 2 && s[1].length && s; });
    assert.deepEqual([list, sites, totals.sites], [['/lazy', '/long'], ['127.0.0.1'], '1']);
    assert.ok(Number(totals['posts read']) >= 40, totals['posts read']);
    await send('Target.activateTarget', { targetId: page.targetId });
    await popupClick(page, 'dashboard');
    await until('the Dashboard to come to the front', () => dash.value(`document.visibilityState === 'visible'`), 5000);
    assert.equal((await targets()).filter((t) => t.type === 'page' && t.url.includes('/dashboard/dashboard.html')).length, 1);
    await dash.value(`document.querySelector('#follows button').click()`);
    await until('the Unfollow', async () => (await shown())[0].length === 1);
    assert.deepEqual(await followed(), [['/long', 'tab']]);
    await send('Page.enable', {}, dash.sessionId);
    await click(dash, `document.getElementById('clear')`);
    await until('the Clear', async () => (await shown())[1].length === 0);
    assert.deepEqual(await followed(), [['/long', 'tab']]);
  });

  test('no error in the background, our pages or a read page', () => { assert.deepEqual(errors, []); });
});
