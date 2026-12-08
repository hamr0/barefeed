// Test harness: run page-side code in headless Chromium (no dependencies: chromium --dump-dom) against HTML text.
// A saved page is not at its real address, so the harness gives it a <base> like a live page has; code that takes the
// address as a parameter (readFields opts.base) is still handed it explicitly.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const CHROMIUM = process.env.CHROMIUM || 'chromium-browser';
export const haveChromium = (() => { try { execFileSync(CHROMIUM, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
export const skipChromium = haveChromium ? false : 'chromium-browser not found (set CHROMIUM=<binary>)';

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
