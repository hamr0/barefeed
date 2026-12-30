// Test harness: run page-side code in headless Chromium (no dependencies: chromium --dump-dom) against HTML text.
// A saved page is not at its real address, so the harness gives it a <base> like a live page has; code that takes the
// address as a parameter (readFields opts.base) is still handed it explicitly.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const CHROMIUM = process.env.CHROMIUM || 'chromium-browser';
export const haveChromium = (() => { try { execFileSync(CHROMIUM, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
export const skipChromium = haveChromium ? false : 'chromium-browser not found (set CHROMIUM=<binary>)';

// barebrowse drives the Firefox tests; looked for where build.mjs looks (it cannot be asked: importing it runs a build)
const BB = [process.env.BAREBROWSE_SRC, ...['../node_modules/barebrowse/src', '../../../barebrowse/src'].map((d) => fileURLToPath(new URL(d, import.meta.url)))].find((d) => d && fs.existsSync(path.join(d, 'firefox.js')));
const bb = (file) => import(pathToFileURL(path.join(BB, file)));
export const skipFirefox = await (async () => { if (!BB) return 'barebrowse/src not found'; try { (await bb('firefox.js')).findFirefox(); return false; } catch { return 'Firefox not found'; } })();

// A real headless Firefox over WebDriver BiDi, the page as a file with page scripts kept. drive() gets: value(js) -> the
// expression's JSON value, key(k) and click({ x, y }) as real input, and front() and back() to put a blank tab before the page (hidden) and to return.
// Input goes to the browser window, as a person's does: sent to the page's own context it is an ordinary task, which waits for
// a reading to end. That needs Firefox's system access, asked for in the environment the launcher passes on.
export async function runInFirefox(html, drive, { base = 'https://example.test/', at } = {}) {   // at: an address that serves html, opened in its place
  const { launchFirefox, cleanupFirefox } = await bb('firefox.js'), { createBiDi } = await bb('bidi.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-ff-'));
  const file = path.join(dir, 'page.html');
  fs.writeFileSync(file, html.replace(/^(\s*<!doctype[^>]*>)?/i, (m) => `${m}<meta charset="utf-8"><base href="${base}">`));
  process.env.MOZ_REMOTE_ALLOW_SYSTEM_ACCESS = '1';
  let browser, bidi;
  try {
    browser = await launchFirefox({ viewport: { width: 1280, height: 900 } });
    bidi = await createBiDi(browser.wsUrl);
    const context = (await bidi.send('browsingContext.getTree', {})).contexts[0].context;
    const window = (await bidi.send('browsingContext.getTree', { 'moz:scope': 'chrome' })).contexts[0].context;
    const read = async (where, js) => JSON.parse((await bidi.evaluate(where, `(async () => JSON.stringify((await (${js})) ?? null))()`)) || 'null');
    await bidi.send('browsingContext.navigate', { context, url: at || pathToFileURL(file).href, wait: 'complete' });
    const page = await read(window, `(() => { gBrowser.selectedBrowser.focus(); const r = gBrowser.selectedBrowser.getBoundingClientRect(); return { x: r.x, y: r.y }; })()`);   // where the page sits in the window
    const act = (actions) => bidi.send('input.performActions', { context: window, actions });
    return await drive({
      value: (js) => read(context, js),
      key: (k) => act([{ type: 'key', id: 'k', actions: [{ type: 'keyDown', value: k }, { type: 'keyUp', value: k }] }]),
      click: ({ x, y }) => act([{ type: 'pointer', id: 'p', actions: [{ type: 'pointerMove', x: Math.round(page.x + x), y: Math.round(page.y + y) }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }]),
      front: () => bidi.send('browsingContext.create', { type: 'tab' }),
      back: () => bidi.send('browsingContext.activate', { context }),
    });
  } finally {
    try { bidi?.close(); } catch { /* already gone */ }
    await cleanupFirefox(browser);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// expression = JS source of one expression, evaluated in the page; its JSON-able value comes back. Page scripts are removed first.
export function runInPage(html, expression, { base = 'https://example.test/', stripScripts = true, width = 1280 } = {}) {
  let h = stripScripts ? html.replace(/<script\b[\s\S]*?<\/script>/gi, '') : html;
  h = h.replace(/^(\s*<!doctype[^>]*>)?/i, (m) => `${m}<meta charset="utf-8"><base href="${base}">`);   // file:// pages carry no charset
  // The read runs on the window load event, not while the HTML is still being parsed: remote pictures load over the live
  // network, readers judge a picture by its rendered size, and an unloaded <img> renders as one line of alt text. Reading
  // at parse time made the same saved page give 1, 8, 3 pictures run to run (it depended on how many had arrived).
  // The expression may return a promise (layer tests wait for the reader); the answer is written when it settles.
  const probe = `<script>(()=>{const run=()=>{const emit=(r)=>{const p=document.createElement('pre');p.id='bf-out';p.textContent=btoa(unescape(encodeURIComponent(JSON.stringify(r===undefined?null:r))));document.documentElement.appendChild(p);};const err=(e)=>emit({__error:String(e&&e.stack||e)});let r;try{r=${expression};}catch(e){return err(e);}Promise.resolve(r).then(emit,err);};if(document.readyState==='complete')run();else window.addEventListener('load',run,{once:true});})()</script>`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-page-'));
  const file = path.join(dir, 'page.html');
  try {
    fs.writeFileSync(file, h.replace(/<\/body>(?![\s\S]*<\/body>)/i, () => probe + '</body>') + (/<\/body>/i.test(h) ? '' : probe));
    const dump = execFileSync(CHROMIUM, ['--headless', '--no-sandbox', '--disable-gpu', `--window-size=${width},1000`, '--virtual-time-budget=3000', '--dump-dom', 'file://' + file], { maxBuffer: 1 << 28, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 120000 });
    const m = dump.match(/<pre id="bf-out">([\s\S]*?)<\/pre>/);
    if (!m) throw new Error('no output from page');
    const r = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'));
    if (r && r.__error) throw new Error(r.__error.split('\n').slice(0, 3).join(' / '));
    return r;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// Same contract as runInPage, but in a real (new headless) browser run over DevTools: it paints frames, so things that need a
// rendering opportunity (IntersectionObserver, requestAnimationFrame) run as they do for a user. Async; page scripts are kept.
// With `key` (a DevTools key name such as 'Escape') a real key press is sent after the expression settles, then `then` is evaluated and its value returned.
export async function runInLivePage(html, expression, { base = 'https://example.test/', width = 1280, timeout = 60000, key, then } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-live-'));
  const file = path.join(dir, 'page.html');
  fs.writeFileSync(file, html.replace(/^(\s*<!doctype[^>]*>)?/i, (m) => `${m}<meta charset="utf-8"><base href="${base}">`));
  const proc = spawn(CHROMIUM, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', `--window-size=${width},1000`, '--remote-debugging-port=0', '--user-data-dir=' + path.join(dir, 'prof'), 'about:blank'], { stdio: 'ignore' });
  try {
    let port;
    for (let i = 0; i < 100 && !port; i++) { await sleep(100); try { port = fs.readFileSync(path.join(dir, 'prof', 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { /* not up yet */ } }
    if (!port) throw new Error('chromium did not start');
    const target = (await (await fetch(`http://127.0.0.1:${port}/json`, { headers: { connection: 'close' } })).json()).find((t) => t.type === 'page');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    let id = 0; const pend = new Map(); const events = [];
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { pend.get(d.id)?.(d); pend.delete(d.id); } else events.push(d); };
    const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, (d) => (d.error ? rej(new Error(d.error.message)) : res(d.result))); ws.send(JSON.stringify({ id: i, method, params })); });
    await send('Page.enable');
    await send('Page.navigate', { url: 'file://' + file });
    for (let i = 0; i < 100 && !events.some((e) => e.method === 'Page.loadEventFired'); i++) await sleep(100);
    let timer;
    const r = await Promise.race([send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('page run timed out')), timeout); })]).finally(() => clearTimeout(timer));
    if (key && !r.exceptionDetails) {
      const k = { key, code: key, windowsVirtualKeyCode: key === 'Escape' ? 27 : 0, nativeVirtualKeyCode: key === 'Escape' ? 27 : 0 };
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
      await sleep(300);
      const t = await send('Runtime.evaluate', { expression: then, returnByValue: true, awaitPromise: true });
      ws.close();
      if (t.exceptionDetails) throw new Error('then: ' + String(t.exceptionDetails.exception && t.exceptionDetails.exception.description));
      return t.result.value === undefined ? null : t.result.value;
    }
    ws.close();
    if (r.exceptionDetails) throw new Error(String((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text).split('\n').slice(0, 3).join(' / '));
    return r.result.value === undefined ? null : r.result.value;
  } finally {
    // the folder is removed only after the browser is gone; a helper of it may still be writing, and a folder left in the
    // temp directory must not replace the test's own result
    const gone = proc.exitCode !== null || proc.signalCode !== null ? null : new Promise((r) => proc.once('close', r));
    proc.kill(); await gone;
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* left in the temp directory */ }
  }
}

// One of the add-on's own pages (popup, Dashboard, Follow) with its scripts run against a stubbed browser, in a frame `width`
// wide (headless Chromium has no window that narrow). `stub` sets w.browser; `steps` fills `out`; `edit` changes the HTML first.
const EXT = new URL('../', import.meta.url);
const lit = (s) => JSON.stringify(s).replace(/</g, '\\u003c');
export function runExtPage(page, stub, steps, { width = 800, query = '', edit = (h) => h } = {}) {
  const at = new URL(page, EXT), read = (u) => fs.readFileSync(u, 'utf8');
  const html = edit(read(at));
  const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => read(new URL(m[1], at)).replace('location.search', JSON.stringify(query)));
  const bare = html.replace(/<script\b[\s\S]*?<\/script>/g, '').replace('<link rel="stylesheet" href="../ui.css">', () => `<style>${read(new URL('ui.css', EXT))}</style>`);
  return runInPage('<!doctype html><body></body>', `(async () => {
    const f = document.createElement('iframe'); f.style.cssText = 'width:${width}px;height:900px;border:0'; document.body.appendChild(f);
    const w = f.contentWindow; w.document.open(); w.document.write(${lit(bare)}); w.document.close();
    const out = {}, sent = [], tick = () => new Promise((r) => setTimeout(r, 50)), d = w.document;
    ${stub}
    w.browser.runtime.getManifest ||= () => ({ version: '1.2.0' });
    for (const s of ${lit(scripts)}) w.eval(s);
    await tick();
    const text = (sel) => [...d.querySelectorAll(sel)].map((e) => e.textContent.trim()), shown = (id) => !d.getElementById(id).hidden;
    ${steps}
    out.wide = d.documentElement.scrollWidth; out.imgs = d.querySelectorAll('img').length;
    return out; })()`);
}
