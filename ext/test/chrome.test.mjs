// The Chrome build: the folder pack.mjs writes (here a temporary one, never ext/out/chrome/, which may be loaded), then that folder loaded as an extension into headless
// Chromium and used on invented pages served from this machine. The DevTools Extensions domain loads it and presses its toolbar
// button, so activeTab is granted as by a person's click, with no site permission.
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
const PAGES = {
  '/list': list(0, '<a href="/list2">Next page</a>'),
  '/list2': list(8),
  '/article': `<!doctype html><html><head><title>The bridge stays closed</title></head><body><article><h1>The bridge stays closed</h1>${Array.from({ length: 8 }, (_, i) => `<p>Part ${i + 1}. ${PARA.repeat(3)}</p>`).join('')}</article></body></html>`,
};

describe('chrome: the loaded extension', { skip: skipChromium, timeout: 240000 }, () => {
  let dir, proc, server, origin, id, worker;
  const errors = [];   // uncaught errors and console errors or warnings of the worker, the popup and the pages
  const waiting = new Map(), sessions = new Map();
  let n = 0, rest = '';
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => {
    waiting.set(++n, (m) => (m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result)));
    proc.stdio[3].write(JSON.stringify({ id: n, method, params, sessionId }) + '\0');
  });
  function received(m) {
    if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); return; }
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
    page.tab = await worker.value(`browser.tabs.query({ active: true, currentWindow: true }).then(([t]) => t.id)`);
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
  async function popupRead(page) {
    const pop = await popup(page);
    await pop.value(`document.getElementById('read').click()`).catch(() => {});   // it may close before it answers
    await popupGone();
  }
  // the command is fired in the background: a key sent over DevTools does not reliably reach a command in headless mode
  const shortcut = (page) => worker.value(`browser.tabs.get(${page.tab}).then((tab) => chrome.commands.onCommand.dispatch('read-page', tab))`);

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
    pack();
    server = http.createServer((q, r) => { r.writeHead(PAGES[q.url] ? 200 : 204, { 'content-type': 'text/html; charset=utf-8' }); r.end(PAGES[q.url] || ''); });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    origin = `http://127.0.0.1:${server.address().port}`;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-crx-'));
    proc = spawn(CHROMIUM, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--window-size=1280,1000', '--remote-debugging-pipe',
      '--enable-unsafe-extension-debugging', '--user-data-dir=' + dir, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    proc.stdio[4].setEncoding('utf8').on('data', (d) => {
      const parts = (rest + d).split('\0');
      rest = parts.pop();
      for (const p of parts) received(JSON.parse(p));
    });
    ({ id } = await send('Extensions.loadUnpacked', { path: OUT }));
    const found = await until('the background to start', async () => (await targets()).find((t) => t.type === 'service_worker' && t.url === `chrome-extension://${id}/bg.js`), 10000);
    worker = await attach(found.targetId, 'background');
  }, { timeout: 60000 });

  after(async () => {
    if (proc) {
      const gone = proc.exitCode !== null || proc.signalCode !== null ? null : new Promise((r) => proc.once('close', r));
      proc.kill(); await gone;
    }
    server?.closeAllConnections(); server?.close();
    if (dir) try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* left in the temp directory */ }
  });

  test('the background starts, and the shortcut is Alt+Shift+U', async () => {
    assert.equal(await worker.value('browser.runtime.onMessage.hasListeners() && browser.commands.onCommand.hasListeners()'), true);
    assert.deepEqual(await worker.value(`browser.commands.getAll().then((all) => all.filter((c) => c.name === 'read-page').map((c) => c.shortcut))`), ['Alt+Shift+U']);
  });

  test('a list: the popup reads it, Load more brings the next page, a second press and Esc and Close each close', async () => {
    const page = await open(`${origin}/list`);
    await popupRead(page);
    const first = await read(page);
    assert.equal(first.pill, 'Page');
    assert.equal(first.posts.length, 8);
    for (const [i, text] of first.posts.entries()) assert.match(text, new RegExp(`Headline number ${i} `));
    await until('the count to be stored', () => worker.value(`browser.storage.local.get('stats').then((s) => Object.values(s.stats?.months || {}).some((m) => m['127.0.0.1']?.posts === 8))`), 5000);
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
    const page = await open(`${origin}/article`);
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
    await until('the badge', () => worker.value(`browser.action.getBadgeText({ tabId: ${page.tab} }).then((t) => t === 'N/A')`), 5000);
  });

  test('no error in the background, the popup or a page', () => { assert.deepEqual(errors, []); });
});
