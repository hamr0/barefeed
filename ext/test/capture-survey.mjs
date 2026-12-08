// Survey capture: one page load (no cookies, generic UA) + at most one feed fetch per site, saved as page.html, tree-screenN.txt,
// meta.json, feed.xml. Capture only; the extractor is never run here. Needs chromium (CHROMIUM env) and ext/vendor.
//   node ext/test/capture-survey.mjs capture [site ...]   -> fixtures/survey/all/<site>-<time>/   (default: CORPUS, then RESERVE to fill blocked ones)
//   node ext/test/capture-survey.mjs split                -> seeded split of captured, unblocked sites into dev/ and sealed/, writes split.json
// Blocked = see blockedReason (status, size, bot-wall title; judged from the response only, never from extractor output).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { treeTextFromPage } from '../lib/extract/tree.mjs';
import { pageSignals, detectRoute } from '../lib/routes/detect.mjs';
import { CORPUS, RESERVE } from './survey-corpus.mjs';

export const UA = 'barefeed-poc';
export const SEED = 20261208, N_SEALED = 10;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, 'fixtures/survey');
const AX = fs.readFileSync(path.join(HERE, '../vendor/ax-inpage.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString().replace(/:/g, '-').replace(/\.\d+Z$/, 'Z');

// Blocked: a bot wall or an error page. A 403 that still delivered a full page (unixse: 600 KB list) is not blocked.
export const blockedReason = (status, bytes, title, url = '') => (/^chrome-error:/.test(url) || (status && status >= 400 && bytes < 100000) || bytes < 4000 || /just a moment|access denied|attention required|captcha|are you a robot|verify you are human/i.test(title) ? `status ${status}, ${bytes} bytes, title "${title}"` : null);

async function captureSite(site, url, kind, screens = 2) {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-surv-'));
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
    await send('Emulation.setUserAgentOverride', { userAgent: UA });
    await send('Page.navigate', { url });
    for (let i = 0; i < 60 && !events.some((e) => e.method === 'Page.loadEventFired'); i++) await sleep(500);
    const doc = events.find((e) => e.method === 'Network.responseReceived' && e.params.type === 'Document');
    await sleep(3000);
    const dir = path.join(ROOT, 'all', `${site}-${stamp()}`);
    fs.mkdirSync(dir, { recursive: true });
    const trees = [];
    for (let s = 0; s < screens; s++) {
      if (s) { await ev('window.scrollBy(0, innerHeight * 0.9)'); await sleep(2500); }
      trees.push(await treeTextFromPage(await ev(AX)));
      fs.writeFileSync(path.join(dir, `tree-screen${s}.txt`), trees[s]);
    }
    const html = await ev('"<!DOCTYPE html>\\n" + document.documentElement.outerHTML');
    fs.writeFileSync(path.join(dir, 'page.html'), html);
    const finalUrl = await ev('location.href'), title = await ev('document.title');
    const signals = await ev(`(${pageSignals})(document, ${JSON.stringify({ base: finalUrl })})`);
    const detected = detectRoute(signals);
    const status = doc?.params.response.status ?? null;
    const blocked = blockedReason(status, html.length, title, finalUrl);
    const meta = { site, kind, url, finalUrl, time: new Date().toISOString(), status, title, ua: UA, htmlBytes: html.length, treeScreens: screens, feedLinks: signals.links.filter((l) => /rss|atom|json|xml/.test(l.type)), detected, blocked, feedFile: null };
    // at most one feed fetch, the feed the page advertises first (detectRoute's choice); nothing for protocol/page routes
    const feedUrl = detected.route === 1 ? detected.feedUrl : (meta.feedLinks.find((l) => /^https?:/.test(l.href)) || {}).href;
    if (feedUrl && !blocked) {
      try {
        const r = await fetch(feedUrl, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/atom+xml, application/xml, */*' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
        const text = await r.text();
        meta.feedFetch = { url: feedUrl, status: r.status, bytes: text.length };
        if (r.ok && /<(rss|feed|rdf:RDF)[\s>]|^\s*\{/i.test(text)) { fs.writeFileSync(path.join(dir, 'feed.xml'), text); meta.feedFile = 'feed.xml'; }
      } catch (e) { meta.feedFetch = { url: feedUrl, error: String(e.message || e) }; }
    }
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 1) + '\n');
    ws.close();
    return { dir, meta };
  } finally { proc.kill(); await sleep(500); fs.rmSync(prof, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); }
}

function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export function seededSplit(sites, seed = SEED, nSealed = N_SEALED) {
  const a = [...sites].sort(), r = mulberry32(seed);
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return { sealed: a.slice(0, nSealed).sort(), dev: a.slice(nSealed).sort() };
}

async function capture(only) {
  const list = only.length ? [...CORPUS, ...RESERVE].filter((r) => only.includes(r[0])) : CORPUS;
  const bad = [];
  for (const [site, url, kind] of list) {
    try { const { dir, meta } = await captureSite(site, url, kind); console.log(site, meta.status, meta.htmlBytes, meta.blocked ? 'BLOCKED ' + meta.blocked : 'ok', 'feed:', meta.feedFile ? meta.feedFetch.bytes : meta.feedLinks.length ? 'failed' : 'none', path.basename(dir)); if (meta.blocked) bad.push(site); }
    catch (e) { console.log(site, 'ERROR', e.message); bad.push(site); }
    await sleep(2000);
  }
  if (bad.length) console.log('blocked/failed:', bad.join(' '));
}

// First run: the seeded shuffle above. Later runs (a blocked site replaced): existing assignments stay exactly as they were, a
// site that is now blocked drops out, a new site goes to sealed when sha1(seed:site) is divisible by 3, else to dev. Nothing moves.
function split() {
  const all = path.join(ROOT, 'all'), spFile = path.join(ROOT, 'split.json');
  const sites = {};
  for (const d of fs.readdirSync(all).sort()) {
    const m = JSON.parse(fs.readFileSync(path.join(all, d, 'meta.json'), 'utf8'));
    if (!blockedReason(m.status, m.htmlBytes, m.title, m.finalUrl)) sites[m.site] = d;   // latest capture wins
  }
  let sp = seededSplit(Object.keys(sites)), removed = [];
  if (fs.existsSync(spFile)) {
    const old = JSON.parse(fs.readFileSync(spFile, 'utf8'));
    removed = [...old.dev, ...old.sealed].filter((s) => !sites[s]);
    sp = { dev: old.dev.filter((s) => sites[s]), sealed: old.sealed.filter((s) => sites[s]) };
    for (const s of Object.keys(sites)) if (!sp.dev.includes(s) && !sp.sealed.includes(s)) (parseInt(createHash('sha1').update(`${SEED}:${s}`).digest('hex').slice(0, 8), 16) % 3 === 0 ? sp.sealed : sp.dev).push(s);
    sp.dev.sort(); sp.sealed.sort();
    removed = removed.concat(old.removed || []);
  }
  for (const part of ['dev', 'sealed']) { fs.mkdirSync(path.join(ROOT, part), { recursive: true }); for (const s of sp[part]) fs.cpSync(path.join(all, sites[s]), path.join(ROOT, part, sites[s]), { recursive: true }); }
  for (const s of removed) for (const part of ['dev', 'sealed']) for (const d of fs.readdirSync(path.join(ROOT, part))) if (d.startsWith(s + '-')) fs.rmSync(path.join(ROOT, part, d), { recursive: true });
  fs.writeFileSync(spFile, JSON.stringify({ seed: SEED, nSealed: N_SEALED, algorithm: 'first run: sort names; mulberry32(seed) Fisher-Yates from the end; first nSealed = sealed. Later runs keep assignments, new sites by sha1(seed:site) % 3', ...sp, removed, dirs: sites }, null, 1) + '\n');
  console.log('dev', sp.dev.length, 'sealed', sp.sealed.length, 'removed', removed.join(' '));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'capture') await capture(rest); else if (cmd === 'split') split(); else { console.error('usage: capture-survey.mjs capture [site...] | split'); process.exit(2); }
}
