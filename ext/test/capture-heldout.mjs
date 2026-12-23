// Capture a held-out page: rendered DOM after load + scrolls, barebrowse pruned tree text per screen, meta.json (no cookies, one load).
// Usage: node ext/test/capture-heldout.mjs <site> <url> [screens=2]   -> ext/test/fixtures/heldout/<site>-<ISO time>/
// Needs headless chromium (CHROMIUM env or chromium-browser) and ext/vendor (node ext/build.mjs). Dependency-free (CDP over Node's WebSocket).
// Do not run the extractor on these pages: they are the answer-key set. meta.json "expectation" is written by hand afterwards.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { treeTextFromPage } from '../lib/extract/tree.mjs';

const [site, url, screensArg] = process.argv.slice(2);
if (!site || !url) { console.error('usage: capture-heldout.mjs <site> <url> [screens]'); process.exit(2); }
const screens = Number(screensArg || 2);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const AX = fs.readFileSync(path.join(HERE, '../vendor/ax-inpage.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-held-'));
const proc = spawn(process.env.CHROMIUM || 'chromium-browser', ['--headless=new', '--no-sandbox', '--disable-gpu', '--window-size=1280,1000', '--remote-debugging-port=0', '--user-data-dir=' + prof, 'about:blank'], { stdio: 'ignore' });
try {
  let port;
  for (let i = 0; i < 100 && !port; i++) { await sleep(100); try { port = fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} }
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const pend = new Map(); const events = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { pend.get(d.id)?.(d); pend.delete(d.id); } else events.push(d); };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, (d) => (d.error ? rej(new Error(d.error.message)) : res(d.result))); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value; };

  await send('Network.enable'); await send('Page.enable');
  await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36' });
  await send('Page.navigate', { url });
  for (let i = 0; i < 60 && !events.some((e) => e.method === 'Page.loadEventFired'); i++) await sleep(500);
  const doc = events.find((e) => e.method === 'Network.responseReceived' && e.params.type === 'Document');
  await sleep(3000);

  const dir = path.join(HERE, 'fixtures/heldout', `${site}-${new Date().toISOString().replace(/:/g, '-').replace(/\.\d+Z$/, 'Z')}`);
  fs.mkdirSync(dir, { recursive: true });
  const trees = [];
  for (let s = 0; s < screens; s++) {
    if (s) { await ev('window.scrollBy(0, innerHeight * 0.9)'); await sleep(2500); }
    trees.push(await treeTextFromPage(await ev(AX)));
    fs.writeFileSync(path.join(dir, `tree-screen${s}.txt`), trees[s]);
  }
  fs.writeFileSync(path.join(dir, 'page.html'), await ev('"<!DOCTYPE html>\\n" + document.documentElement.outerHTML'));
  const feeds = await ev(`[...document.querySelectorAll('link[rel~="alternate"]')].filter(l => /rss|atom|json|xml/i.test(l.type)).map(l => ({ type: l.type, title: l.title, href: l.href }))`);
  const meta = { site, url, finalUrl: await ev('location.href'), time: new Date().toISOString(), status: doc?.params.response.status ?? null, title: await ev('document.title'), feedLinks: feeds, treeScreens: screens, expectation: 'TODO hand-written' };
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 1) + '\n');
  console.log(dir, meta.status, meta.finalUrl, 'feeds:', feeds.length, 'tree chars:', trees.map((t) => t.length).join(','));
  ws.close();
} finally { proc.kill(); await sleep(500); fs.rmSync(prof, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); }
