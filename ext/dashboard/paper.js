// The paper on the Dashboard: the latest one, Generate, and while one is being made its bar and Stop. The run itself is
// the background's (lib/paper/run.mjs, the only writer of "making"), so this page can be closed and opened again. The one thing
// written here is the number of pages chosen ("paper-pages").
import { createPapers } from '../lib/paper/store.mjs';
import { PAGES, ALL_SITES } from '../lib/paper/run.mjs';

const WAKE = 5000;   // while a paper is made: asking wakes the background, which would mark a run it lost as cut short
const REFUSED = 'Firefox did not give the permission, so barefeed cannot open the pages.';
const $ = (id) => document.getElementById(id);
const papers = createPapers(browser.storage.local);
const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
let beat = null, said = '';

const stored = async (key) => (await browser.storage.local.get(key))[key];
const wake = () => browser.runtime.sendMessage({ type: 'bf-paper-wake' }).catch(() => {});

function why(making) {
  if (making?.state === 'failed') return `No paper was made. ${making.reason}`;
  if (making?.state === 'stopped') return 'Stopped. Nothing was stored.';
  if (making?.state === 'interrupted') return 'The last paper did not finish: Firefox or barefeed closed while it was being made.';
  return '';
}

async function draw() {
  const [making, list] = await Promise.all([stored('making'), papers.list().catch(() => [])]);
  const running = making?.v === 1 && making.state === 'running', latest = list[0];
  $('paperidle').hidden = running;
  $('making').hidden = !running;
  if (running) {
    $('makingline').textContent = `Making Vol. ${making.vol}`;
    $('bar').setAttribute('aria-valuenow', making.percent);
    $('bar').firstElementChild.style.width = `${making.percent}%`;
    $('percent').textContent = `${making.percent}%`;
    $('doing').textContent = making.doing || '';
    beat ||= setInterval(wake, WAKE);
    return;
  }
  clearInterval(beat);
  beat = null;
  $('paperline').textContent = latest ? `Vol. ${latest.vol}  |  ${day(latest.date)}  |  ${latest.pages} page${latest.pages === 1 ? '' : 's'}` : 'No paper yet.';
  $('paperopen').hidden = !latest;
  $('generate').textContent = latest ? 'Generate a new one' : 'Generate';
  $('generate').className = latest ? '' : 'main';
  $('generate').disabled = false;
  $('papersay').textContent = said || why(making);
}

async function generate() {
  let allowed = false;
  try { allowed = await browser.permissions.request({ origins: ALL_SITES }); } catch { /* treated as refused */ }   // asked right in the click
  said = allowed ? '' : REFUSED;
  if (allowed) {
    $('generate').disabled = true;
    const started = await browser.runtime.sendMessage({ type: 'bf-paper-start', pages: Number($('pages').value) });
    if (!started) said = 'A paper cannot be made now. One may already be in the making.';
  }
  await draw();
}

async function setUp() {
  const chosen = Number(await stored('paper-pages')) || PAGES.from;
  $('pages').replaceChildren(...Array.from({ length: PAGES.most }, (_, i) => { const o = new Option(String(i + 1), String(i + 1)); o.selected = i + 1 === chosen; return o; }));
  $('pages').addEventListener('change', () => browser.storage.local.set({ 'paper-pages': Number($('pages').value) }));
  $('generate').addEventListener('click', generate);
  $('stop').addEventListener('click', () => browser.runtime.sendMessage({ type: 'bf-paper-stop' }));
  browser.storage.onChanged.addListener(() => draw());
  await wake();
  await draw();
}
setUp().catch((e) => console.warn('barefeed: the newspaper part did not start', e));
