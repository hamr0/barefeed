// The papers on the Dashboard: the latest one, links to the earlier ones, Delete, Generate, and while one is being made its
// bar and Stop. The run itself is the background's (lib/paper/run.mjs, the only writer of "making"), so this page can be closed
// and opened again; Delete asks bg.js. The one thing written here is the number of pages chosen ("paper-pages"), never from a
// private window.
import { createPapers } from '../lib/paper/store.mjs';
import { PAGES, ALL_SITES } from '../lib/paper/run.mjs';

const WAKE = 5000;   // while a paper is made: asking again wakes the background, which would mark a run it lost as cut short
const PRIVATE = 'barefeed makes no newspaper from a private window, so that nothing from it is stored. Press Generate in an ordinary window.';
const REFUSED = 'The browser did not give the permission, so barefeed cannot open the pages.';
const $ = (id) => document.getElementById(id);
const papers = createPapers(browser.storage.local);
const day = (iso, month = 'long') => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month });
let beat = null, said = '', latestVol = 0, drawn = '';

const stored = async (key) => (await browser.storage.local.get(key))[key];
// the runner's own word on the run: with storage full or failing, the stored copy stays behind it
const makingNow = async () => (await browser.runtime.sendMessage({ type: 'bf-paper-wake' }).catch(() => null)) || stored('making');

function why(making) {
  if (making?.state === 'failed') return `No paper was made. ${making.reason}`;
  if (making?.state === 'stopped') return 'Stopped. Nothing was stored.';
  if (making?.state === 'interrupted') return 'The last paper did not finish: the browser or barefeed closed while it was printing.';
  return '';
}

async function remove(vol) {
  if (!confirm(`Delete Vol. ${vol}? This cannot be undone.`)) return;
  // the keyboard stays at the same place: the next paper's button, else Generate
  const buttons = () => [...document.querySelectorAll('#paperdelete, #earlier button')].filter((b) => !b.closest('[hidden]'));
  const at = buttons().indexOf(document.activeElement);
  const gone = await browser.runtime.sendMessage({ type: 'bf-paper-delete', vol });
  said = gone === false ? `Vol. ${vol} was not deleted: the browser could not store the change.` : '';
  await draw();
  if (at >= 0) (buttons()[at] || buttons().at(-1) || $('generate')).focus();
}

// drawn anew only when the papers changed: a run changes storage all the time, and a new link would lose the keyboard
function drawEarlier(list) {
  const key = list.map((p) => p.vol).join();
  $('earlier').hidden = !list.length;
  if (key === drawn) return;
  drawn = key;
  $('earlierlist').replaceChildren(...list.flatMap((p) => {
    const item = document.createElement('span'), a = document.createElement('a'), x = document.createElement('button');
    a.href = `../paper/paper.html#${p.vol}`;
    a.textContent = `Vol. ${p.vol}, ${day(p.date, 'short')}`;
    x.type = 'button';
    x.textContent = '×';
    x.title = 'Delete';
    x.setAttribute('aria-label', `Delete Vol. ${p.vol}`);
    x.addEventListener('click', () => remove(p.vol));
    item.append(a, x);
    return [item, ' '];
  }));
}

async function draw() {
  const [making, list] = await Promise.all([makingNow(), papers.list().catch(() => [])]);
  const running = making?.v === 1 && making.state === 'running', latest = list[0];
  drawEarlier(list.slice(1));
  $('paperidle').hidden = running;
  $('making').hidden = !running;
  if (running) {
    $('makingline').textContent = `Printing Vol. ${making.vol}`;
    $('bar').setAttribute('aria-valuenow', making.percent);
    $('bar').firstElementChild.style.width = `${making.percent}%`;
    $('percent').textContent = `${making.percent}%`;
    $('doing').textContent = making.doing || '';
    beat ||= setInterval(draw, WAKE);
    return;
  }
  clearInterval(beat);
  beat = null;
  $('paperline').textContent = latest ? `Vol. ${latest.vol}  |  ${day(latest.date)}  |  ${latest.pages} page${latest.pages === 1 ? '' : 's'}` : 'No paper yet.';
  $('paperopen').hidden = !latest;
  latestVol = latest?.vol;
  $('paperdelete').hidden = !latest;
  if (latest) $('paperdelete').setAttribute('aria-label', `Delete Vol. ${latest.vol}`);
  $('generate').textContent = latest ? 'Generate a new one' : 'Generate';
  $('generate').className = latest ? '' : 'main';
  $('generate').disabled = false;
  $('papersay').textContent = said || why(making);
}

async function generate() {
  if (browser.extension.inIncognitoContext) { said = PRIVATE; await draw(); return; }
  let allowed = false;
  try { allowed = await browser.permissions.request({ origins: ALL_SITES }); } catch { /* treated as refused */ }   // asked right in the click
  said = allowed ? '' : REFUSED;
  if (allowed) {
    $('generate').disabled = true;
    const started = await browser.runtime.sendMessage({ type: 'bf-paper-start', pages: Number($('pages').value) });
    if (!started) said = 'A paper cannot be made now. One may already be printing.';
  }
  await draw();
}

async function setUp() {
  const chosen = Number(await stored('paper-pages')) || PAGES.from;
  $('pages').replaceChildren(...Array.from({ length: PAGES.most }, (_, i) => { const o = new Option(String(i + 1), String(i + 1)); o.selected = i + 1 === chosen; return o; }));
  $('pages').addEventListener('change', () => { if (!browser.extension.inIncognitoContext) browser.storage.local.set({ 'paper-pages': Number($('pages').value) }); });
  $('generate').addEventListener('click', generate);
  $('paperdelete').addEventListener('click', () => remove(latestVol));
  $('stop').addEventListener('click', () => browser.runtime.sendMessage({ type: 'bf-paper-stop' }));
  browser.storage.onChanged.addListener(() => draw());
  await draw();
}
setUp().catch((e) => console.warn('barefeed: the newspaper part did not start', e));
