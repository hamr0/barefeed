// The Chrome build: the folder pack.mjs writes (here a temporary one, never dist/chrome/, which may be loaded), then that folder loaded as an extension into headless
// Chromium and used on invented pages served from this machine. The DevTools Extensions domain loads it and presses its toolbar
// button, so activeTab is granted as by a person's click: reading is tried with no site permission, following with it given.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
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
  fs.copyFileSync(path.join(EXT, 'manifest.json'), path.join(other, 'manifest.json'));   // nor a copy of the source, which has our name
  assert.throws(() => pack(other), /holds something else/);
  assert.deepEqual(fs.readdirSync(other).sort(), ['keep.txt', 'manifest.json']);
  const ours = json(path.join(EXT, 'manifest.json')), m = json(path.join(OUT, 'manifest.json'));
  for (const k of ['manifest_version', 'name', 'version', 'description', 'icons', 'optional_host_permissions', 'options_ui']) assert.deepEqual(m[k], ours[k], k);
  assert.deepEqual(m.permissions, [...ours.permissions, 'offscreen', 'unlimitedStorage']);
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

// name -> content of a zip as pack.mjs writes it (deflated files, no extras)
function unzip(file) {
  const z = fs.readFileSync(file), out = {};
  for (let at = 0; z.readUInt32LE(at) === 0x04034b50;) {
    const size = z.readUInt32LE(at + 18), name = z.toString('utf8', at + 30, at + 30 + z.readUInt16LE(at + 26)), from = at + 30 + Buffer.byteLength(name);
    out[name] = zlib.inflateRawSync(z.subarray(from, from + size));
    at = from + size;
  }
  return out;
}
const pinned = fs.existsSync(path.join(EXT, 'node_modules', 'barebrowse', 'src'));

test('pack: each browser folder is its zip, the Chrome one is Firefox\'s with the offscreen page and its own manifest, the same every time', { skip: !pinned && 'run "npm ci" in ext/' }, () => {
  // in a copy of ext/, so that dist/, which may hold folders browsers have loaded, is not written
  const root = path.join(TMP, 'repo'), ext = path.join(root, 'ext');
  fs.cpSync(EXT, ext, { recursive: true, filter: (f) => !/^(node_modules|test|out|vendor|dist)(\/|$)/.test(path.relative(EXT, f)) });
  fs.symlinkSync(path.join(EXT, 'node_modules'), path.join(ext, 'node_modules'));
  for (const f of ['LICENSE', 'NOTICE', 'BUILD.md']) fs.copyFileSync(path.join(EXT, '..', f), path.join(root, f));
  const version = json(path.join(ext, 'manifest.json')).version, dist = path.join(root, 'dist'), zipped = (kind) => path.join(dist, `barefeed-${version}-${kind}.zip`);
  const full = () => execFileSync(process.execPath, [path.join(ext, 'pack.mjs')], { stdio: 'pipe' });
  const zips = () => ['firefox', 'chrome', 'source'].map((kind) => fs.readFileSync(zipped(kind)));
  full();
  const first = zips();
  full();
  assert.deepEqual(zips(), first);
  assert.ok(!fs.existsSync(path.join(ext, 'out')), 'nothing is written to ext/out');
  const chrome = unzip(zipped('chrome')), firefox = unzip(zipped('firefox'));
  assert.deepEqual(Object.keys(chrome).sort(), [...Object.keys(firefox), 'paper/press.html', 'paper/press.js'].sort());
  assert.ok(!('paper/press.html' in firefox || 'paper/press.js' in firefox));
  for (const f of ['licenses/readability-LICENSE.md', 'licenses/barebrowse-LICENSE', 'licenses/barebrowse-NOTICE', 'LICENSE', 'NOTICE']) assert.ok(chrome[f]?.length, f);
  for (const [browser, zipFiles] of Object.entries({ firefox, chrome })) {
    for (const [name, data] of Object.entries(zipFiles)) assert.deepEqual(data, fs.readFileSync(path.join(dist, browser, name)), `${browser}/${name}`);
    assert.equal(Object.keys(zipFiles).length, fs.readdirSync(path.join(dist, browser), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length, browser);
  }
  assert.deepEqual(JSON.parse(chrome['manifest.json']).background, { service_worker: 'bg.js', type: 'module' });
  assert.ok(JSON.parse(firefox['manifest.json']).browser_specific_settings);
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
// a picture the newspaper's look keeps: large enough, and no flat colour
function png(w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0, s = 1; y < h; y++) for (let x = 1; x <= w * 3; x++) raw[y * (w * 3 + 1) + x] = (s = (s * 1103515245 + 12345) % 2147483648) >> 16;
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 2], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const PICTURE = png(240, 160);
// two followed pages for the newspaper: headlines that open as long articles, and short posts, some with a picture and one
// with a link to another site (the same server under its other name)
const report = (n) => `<!doctype html><html><head><title>Invented report ${n}</title></head><body><article><h1>Invented report number ${n} from the harbour</h1>${Array.from({ length: 12 }, (_, i) => `<p>Report ${n}, part ${i + 1}. ${'The harbour board heard the same three people again and put the question off until the tide tables are in. '.repeat(3)}</p>`).join('')}</article></body></html>`;
const NEWS = `<!doctype html><html><head><title>Invented News</title></head><body><main>${Array.from({ length: 12 }, (_, i) => `<div class="card"><h3><a href="/story/${i + 1}">Invented report number ${i + 1} from the harbour</a></h3><p>A short line about report ${i + 1}.</p></div>`).join('')}</main></body></html>`;
const talk = (other) => `<!doctype html><html><head><title>Invented Talk</title></head><body><main>${Array.from({ length: 90 }, (_, i) => `<article><p>Invented note number ${i + 1}: the ferry was late again and the queue reached the bakery, which did not mind at all. ${`By noon note ${i + 1} had been read out twice on the quay, and nobody there could say when the next boat would come. `.repeat(4)}</p>${i % 5 === 1 ? '<img src="/pic.png" width="240" height="160" alt="">' : ''}${i === 0 ? `<p>The timetable is here: <a href="${other}/story/99">the new timetable</a></p>` : ''}<a href="/t/${i + 1}"><time datetime="2026-12-01T10:00:00Z">2 hours ago</time></a></article>`).join('')}</main></body></html>`;

const PARA = 'The town council met on a quiet evening and spent most of it on the bridge, which has been closed since the spring floods. ';
const NOTHING = '<!doctype html><html><head><title>Invented list</title></head><body><p>Nothing yet.</p></body></html>';
const PAGES = {
  '/list': list(0, '<a href="/list2">Next page</a>'),
  '/list2': list(8),
  '/long': `<!doctype html><html><head><title>Invented list</title></head><body><main>${Array.from({ length: 40 }, (_, i) => card(i)).join('')}</main></body></html>`,
  '/once': list(0),
  // eight cards, and eight more each time the end of the list comes on screen
  '/lazy': list(0, `<div id="end" style="height:40px"></div><script>const card = ${card}; let n = 8; new IntersectionObserver((seen) => { if (seen[0].isIntersecting && n < 48) for (let i = 0; i < 8; i++) document.querySelector('main').insertAdjacentHTML('beforeend', card(n++)); }).observe(document.getElementById('end'));</script>`),
  // thirty notes, and thirty more each time the end of the list comes on screen
  '/grows': `<!doctype html><html><head><title>Invented Talk</title></head><body><main></main><div id="end" style="height:40px"></div><script>let n = 0; const more = () => { for (let k = 0; k < 30 && n < 120; k++) document.querySelector('main').insertAdjacentHTML('beforeend', '<article><p>Invented note number ' + ++n + ' about the ferry, the bakery and the long queue on the quay this morning.</p><a href="/t/' + n + '"><time datetime="2026-12-01T10:00:00Z">2 hours ago</time></a></article>'); }; more(); new IntersectionObserver((seen) => { if (seen[0].isIntersecting) more(); }).observe(document.getElementById('end'));</script></body></html>`,
  '/article': `<!doctype html><html><head><title>The bridge stays closed</title></head><body><article><h1>The bridge stays closed</h1>${Array.from({ length: 8 }, (_, i) => `<p>Part ${i + 1}. ${PARA.repeat(3)}</p>`).join('')}</article></body></html>`,
};

// A browser of its own for the suite that calls this, with the built extension loaded and the invented pages served. With
// `sites`, a copy whose manifest is given the site permission at install: DevTools cannot answer the permission prompt.
function loaded({ sites = false } = {}) {
  let dir, proc, server, id;
  const b = { served: {} };   // worker and origin are set before the first test
  const errors = [];   // uncaught errors and console errors or warnings of the worker, the popup and the pages
  const waiting = new Map(), sessions = new Map(), printing = new Set();
  let n = 0, rest = '';
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => {
    const answer = (m) => (m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result));
    waiting.set(++n, Object.assign(answer, { sessionId }));
    proc.stdio[3].write(JSON.stringify({ id: n, method, params, sessionId }) + '\0');
  });
  function received(m) {
    if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); return; }
    if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }, m.sessionId);   // "Clear counts?"
    // DevTools never answers a call whose page closed while it was pending, and until() cannot end one
    if (m.method === 'Target.detachedFromTarget') for (const [k, answer] of waiting) if (answer.sessionId === m.params.sessionId) { waiting.delete(k); answer({ error: { message: 'the page closed' } }); }
    const who = sessions.get(m.sessionId);
    const seen = m.params?.targetInfo;
    if (/^Target\.target(Created|InfoChanged)$/.test(m.method) && seen.url.endsWith('/paper/press.html') && !printing.has(seen.targetId)) {
      printing.add(seen.targetId);
      attach(seen.targetId, 'printing page').catch(() => {});   // it may be gone already
    }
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

  const quit = async (end) => {
    const gone = proc.exitCode !== null || proc.signalCode !== null ? null : new Promise((r) => proc.once('close', r));
    await end();
    await gone;
  };
  // Chromium on this suite's profile, the extension loaded into it (again, after a restart: its storage is the profile's)
  async function start(folder) {
    rest = '';
    proc = spawn(CHROMIUM, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--window-size=1280,1000', '--remote-debugging-pipe',
      '--enable-unsafe-extension-debugging', '--user-data-dir=' + dir, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    proc.stdio[4].setEncoding('utf8').on('data', (d) => {
      const parts = (rest + d).split('\0');
      rest = parts.pop();
      for (const p of parts) received(JSON.parse(p));
    });
    ({ id } = await send('Extensions.loadUnpacked', { path: folder }));
    b.id = id;
    await send('Target.setDiscoverTargets', { discover: true, filter: [{}] });
    const found = await until('the background to start', async () => (await targets()).find((t) => t.type === 'service_worker' && t.url === `chrome-extension://${id}/bg.js`), 10000);
    b.worker = await attach(found.targetId, 'background');
    // the target is there before its script has run
    await until('the background to listen', () => b.worker.value(`typeof browser === 'object' && browser.runtime.onMessage.hasListeners()`), 10000);
  }
  // the browser closed as a person closes it, and started again on the same profile
  b.restart = async () => {
    await quit(() => send('Browser.close').catch(() => {}));
    await start(sites ? path.join(TMP, 'sites') : OUT);
  };

  before(async () => {
    const folder = sites ? path.join(TMP, 'sites') : OUT;
    pack(folder);
    if (sites) fs.writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({ ...json(path.join(folder, 'manifest.json')), host_permissions: ['http://*/*', 'https://*/*'] }));
    server = http.createServer((q, r) => {
      const n = (b.served[q.url] = (b.served[q.url] || 0) + 1), story = q.url.match(/^\/story\/(\d+)$/);
      const page = q.url === '/once' && n > 1 ? NOTHING : q.url === '/news' ? NEWS : q.url === '/talk' ? talk(b.origin.replace('127.0.0.1', 'localhost')) : story ? report(story[1]) : PAGES[q.url];
      const picture = q.url === '/pic.png';
      r.writeHead(page || picture ? 200 : 204, { 'content-type': picture ? 'image/png' : 'text/html; charset=utf-8' });
      r.end(picture ? PICTURE : page || '');
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    b.origin = `http://127.0.0.1:${server.address().port}`;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-crx-'));
    await start(folder);
  }, { timeout: 60000 });

  after(async () => {
    if (proc) await quit(() => proc.kill());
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

describe('chrome: the newspaper', { skip: skipChromium, timeout: 600000 }, () => {
  const b = loaded({ sites: true });
  const { open, read, click, targets, send, attach, errors } = b;
  const ours = () => `chrome-extension://${b.id}/`;
  async function extPage(name) {
    const { targetId } = await send('Target.createTarget', { url: ours() + name });
    const page = await attach(targetId, name);
    await until(`${name} to load`, () => page.value(`location.href.startsWith('chrome-extension:') && document.readyState === 'complete'`));
    return page;
  }
  const shut = async (page) => {
    await send('Target.closeTarget', { targetId: page.targetId });
    await until('the tab to close', async () => !(await targets()).some((t) => t.targetId === page.targetId), 5000);
  };
  const get = (page, key) => page.value(`browser.storage.local.get(${JSON.stringify(key)}).then((s) => s[${JSON.stringify(key)}] ?? null)`);
  // the followed pages as bg.js stores them, and no paper yet
  const follow = () => b.worker.value(`browser.storage.local.clear().then(() => browser.storage.local.set({ follows: { v: 1, pages: ['news', 'talk'].map((n) => ({ url: '${b.origin}/' + n, name: n, added: '2026-12-01T00:00:00.000Z', way: 'tab' })) } }))`);
  async function generate(pages) {
    const dash = await extPage('dashboard/dashboard.html');
    await until('the Generate button', () => dash.value(`!!document.getElementById('pages').options.length && !document.getElementById('generate').disabled`));
    await send('Target.activateTarget', { targetId: dash.targetId });
    await dash.value(`(() => { const s = document.getElementById('pages'); s.value = '${pages}'; s.dispatchEvent(new Event('change')); })()`);
    await click(dash, `document.getElementById('generate')`);
    await until('the run to start', async () => (await get(dash, 'making'))?.state === 'running');
    return dash;
  }
  const ended = (page, seen) => until('the run to end', async () => { const m = await get(page, 'making'); seen?.add(m.percent); return m.state !== 'running' && m; }, 240000);
  const left = async () => (await targets()).filter((t) => t.type !== 'service_worker' && t.type !== 'tab' && (t.url.startsWith('http') || t.url.startsWith(ours()))).map((t) => t.url.replace(ours(), '').replace(b.origin, '')).sort();
  const offscreen = (page) => page.value(`browser.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }).then((c) => c.length)`);
  const comparable = ({ date, ...paper }) => paper;
  let first;

  test('Generate with every barefeed page closed: a 6 page paper is stored, nothing is left open, the user\'s tab untouched', async () => {
    await follow();
    const mine = await open(`${b.origin}/long`);
    const dash = await generate(6);
    const seen = new Set();
    await shut(dash);
    const made = await until('the run to end', async () => { const m = (await b.worker.value(`browser.storage.local.get('making')`)).making; seen.add(m.percent); return m.state !== 'running' && m; }, 240000);
    assert.deepEqual([made.state, made.percent, made.vol], ['done', 100, 1]);
    assert.ok(seen.size >= 4, `progress seen: ${[...seen]}`);
    await until('the printing page to be closed', () => b.worker.value(`browser.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }).then((c) => !c.length)`), 10000);
    assert.deepEqual(await left(), ['/long']);
    assert.equal(await b.worker.value(`browser.windows.getAll().then((w) => w.length)`), 1);
    assert.equal(await mine.value('location.pathname'), '/long');
    first = (await b.worker.value(`browser.storage.local.get('paper:1')`))['paper:1'].paper;
    assert.deepEqual([first.pages.length, first.note], [6, []]);
    assert.ok(first.articles >= 3 && first.posts >= 10, `${first.articles} articles, ${first.posts} posts`);
    assert.ok(Object.values(first.stories).some((x) => x.pic), 'a picture was looked at and kept');

    const paper = await extPage('paper/paper.html');
    const where = () => paper.value(`document.getElementById('where').textContent`);
    await until('the paper to show', async () => (await where()) === 'Page 1 of 6');
    await send('Target.activateTarget', { targetId: paper.targetId });
    await click(paper, `document.getElementById('next')`);
    await until('the page to turn', async () => (await where()) === 'Page 2 of 6');
    assert.match(await paper.value(`document.getElementById('stage').textContent`), /Invented report number/);

    // the link a post carries: from the paper page into barefeed's article view
    await paper.value(`location.reload()`);
    await until('the paper again', async () => (await where().catch(() => '')) === 'Page 1 of 6');
    for (let n = 2; !(await paper.value(`!!document.querySelector('#stage .pc p.link a[data-read]')`)); n++) {
      assert.ok(n <= 6, 'no post with a link on any page');
      await click(paper, `document.getElementById('next')`);
      await until(`page ${n}`, async () => (await where()) === `Page ${n} of 6`);
      await sleep(800);   // the leaf lands
    }
    await paper.value(`document.querySelector('#stage p.link a[data-read]').scrollIntoView({ block: 'center' })`);
    await click(paper, `document.querySelector('#stage p.link a[data-read]')`);
    const other = `${b.origin.replace('127.0.0.1', 'localhost')}/story/99`;
    const found = await until('the linked page', async () => (await targets()).find((t) => t.type === 'page' && t.url === other));
    const linked = await attach(found.targetId, other);
    const got = await read(linked);
    assert.equal(got.pill, 'Article');
    assert.match(got.posts[0], /Report 99, part 1\./);
    await shut(linked);
    await shut(paper);
  });

  test('the same pages through the direct path, as Firefox runs it: the same stories on the same pages', async () => {
    await follow();
    const blank = await extPage('paper/press.html');   // a blank page of ours, like the background page Firefox measures in
    const direct = await blank.value(`(async () => {
      const [{ createRunner }, { createChecker }, { createPapers }, { createLayout }] = await Promise.all(['run', '../follow/check', 'store', 'layout'].map((m) => import('../lib/paper/' + m + '.mjs')));
      const runner = createRunner({ browser, checker: createChecker(browser), papers: createPapers(browser.storage.local), createLayout });
      await runner.start({ pages: 6, windowId: (await browser.windows.getCurrent()).id });
      await runner.idle();
      return (await browser.storage.local.get('paper:1'))['paper:1'].paper;
    })()`);
    await shut(blank);
    assert.deepEqual(comparable(direct), comparable(first));
  });

  test('a second Generate is refused, a reopened Dashboard shows the run, Stop ends it and leaves nothing', async () => {
    await follow();
    const before = await left();
    await shut(await generate(3));
    const dash = await extPage('dashboard/dashboard.html');
    await until('the run on the Dashboard', () => dash.value(`!document.getElementById('making').hidden && /^Printing Vol\\. 1$/.test(document.getElementById('makingline').textContent)`));
    assert.equal(await dash.value(`browser.runtime.sendMessage({ type: 'bf-paper-start', pages: 3 })`), false);
    await until('a tab of the run', async () => (await left()).some((u) => u === '/news' || u === '/talk' || u.startsWith('/story/')));
    await send('Target.activateTarget', { targetId: dash.targetId });
    await click(dash, `document.getElementById('stop')`);
    assert.equal((await ended(dash)).state, 'stopped');
    await until('the printing page to be closed', async () => !(await offscreen(dash)), 10000);
    await until('the Dashboard to say so', () => dash.value(`document.getElementById('papersay').textContent === 'Stopped. Nothing was stored.'`));
    await shut(dash);
    assert.deepEqual([await left(), await b.worker.value(`browser.storage.local.get('paper:1')`)], [before, {}]);
  });

  test('the browser closed midway: after a restart the run did not finish, and nothing is open', async () => {
    await follow();
    await generate(3);
    await until('a tab of the run', async () => (await left()).some((u) => u.startsWith('/story/')), 60000);
    await b.restart();
    // marked at the start itself, before any page of ours is open to ask
    await until('the lost run to be marked', () => b.worker.value(`browser.storage.local.get('making').then((s) => s.making.state === 'interrupted')`), 10000);
    const dash = await extPage('dashboard/dashboard.html');
    await until('the Dashboard to say so', () => dash.value(`/^The last paper did not finish/.test(document.getElementById('papersay').textContent)`));
    assert.deepEqual([await left(), await offscreen(dash)], [['dashboard/dashboard.html'], 0]);
    await shut(dash);
  });

  test('the background stopped again and again, during visits and after the save: one paper, nothing left open', async () => {
    await follow();
    await open(`${b.origin}/long`);
    const before = await left();
    const dash = await generate(3);
    const found = await until('the printing page', async () => (await targets()).find((t) => t.url === `${ours()}paper/press.html`));
    const press = await attach(found.targetId, 'printing page');
    await send('ServiceWorker.enable', {}, dash.sessionId);
    const kill = () => send('ServiceWorker.stopAllWorkers', {}, dash.sessionId);
    // the save's answer is dropped once, after the background has stored the paper and been stopped
    await press.value(`(() => {
      const real = browser.runtime.sendMessage.bind(browser.runtime);
      window.sent = { lost: 0, save: 0 };
      browser.runtime.sendMessage = async (m) => {
        const got = await real(m).catch(() => null);
        if (m.name === 'save' && !window.sent.save++) { window.dropped = true; await new Promise((ok) => { window.go = ok; }); return undefined; }
        if (!got) window.sent.lost++;
        return got;
      };
    })()`);
    let stops = 0, midVisit = 0, saved = false, sent;
    const made = await until('the run to end', async () => {
      sent = await press.value('[window.sent, !!window.dropped]').catch(() => sent);
      if (sent?.[1] && !saved) { saved = true; await kill(); stops++; await press.value('window.go()'); }
      const m = await get(dash, 'making');
      if (m.state !== 'running') return m;
      const busy = (await left()).some((u) => u.startsWith('/story/') || u === '/news' || u === '/talk');
      if (busy && midVisit < 4) { await kill(); stops++; midVisit++; await sleep(2500); }
      return null;
    }, 240000);
    assert.deepEqual([made.state, made.vol], ['done', 1], made.reason);
    assert.ok(midVisit === 4 && saved, `${midVisit} stops in a visit, save ${saved}`);
    // requests did go unanswered and were sent again, and the save was not one of them
    assert.ok(sent[0].lost > 0, `lost requests: ${sent[0].lost}`);
    assert.equal(sent[0].save, 1);
    console.log(`background stopped ${stops} times, ${sent[0].lost} requests sent again`);
    await until('the printing page to be closed', async () => !(await offscreen(dash)), 20000);
    assert.equal((await get(dash, 'papers')).kept.length, 1);
    assert.equal((await get(dash, 'paper:2')), null);
    await shut(dash);
    await until('the leftovers to be closed', async () => (await left()).length === before.length, 10000);
    assert.deepEqual(await left(), before);
  });

  test('a list followed as a tab that grows only on screen: the paper gets more than its first batch', async () => {
    await b.worker.value(`browser.storage.local.clear().then(() => browser.storage.local.set({ follows: { v: 1, pages: [{ url: '${b.origin}/grows', name: 'grows', added: '2026-12-01T00:00:00.000Z', way: 'tab' }] } }))`);
    const dash = await generate(6);
    assert.equal((await ended(dash)).state, 'done');
    const { paper } = await get(dash, 'paper:1');
    assert.ok(paper.posts > 30, `${paper.posts} posts`);
    await until('the printing page to be closed', async () => !(await offscreen(dash)), 10000);
    await shut(dash);
  });

  test('a DevTools call to a page that closes is rejected, not left waiting', async () => {
    const page = await extPage('dashboard/dashboard.html');
    const end = page.value('new Promise(() => {})').then(() => 'answered', () => 'rejected');
    await shut(page);
    assert.equal(await Promise.race([end, sleep(5000).then(() => 'still waiting')]), 'rejected');
  });

  test('no error in the background, the printing page, our pages or a read page', () => { assert.deepEqual(errors, []); });
});
