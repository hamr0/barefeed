// The test page: a view of the runner in bg.js.
const $ = (id) => document.getElementById(id);
const pct = (n, r) => (r.posts ? `${Math.round((n / r.posts) * 100)}%` : n == null ? '' : '-');
const yn = (v) => (v == null ? '' : v ? 'yes' : 'no');
const COLS = [
  ['site', (r) => r.host], ['what', (r) => r.kind], ['way', (r) => r.way], ['load', (r) => r.load], ['posts', (r) => r.posts],
  ['text', (r) => pct(r.text, r)], ['link', (r) => pct(r.link, r)], ['post link', (r) => pct(r.own, r)], ['picture', (r) => pct(r.pic, r)], ['how read', (r) => r.how],
  ['added by scroll', (r) => r.added], ['article', (r) => r.article], ['chars', (r) => r.chars], ['visibility', (r) => r.visibility],
  ['first read s', (r) => r.firstSeconds], ['scroll s', (r) => r.scrollSeconds], ['25 ms timer took', (r) => (r.timer == null ? '' : `${r.timer} ms`)], ['drawn', (r) => yn(r.frames)],
  ['on-screen watcher', (r) => yn(r.observer)], ['clicks blocked', (r) => r.blocked], ['seconds', (r) => r.seconds], ['looks like', (r) => r.hints], ['note', (r) => r.note],
];
let last = { rows: [], totals: {}, running: false };
const cell = (tag, v) => { const e = document.createElement(tag); e.textContent = v ?? ''; return e; };
const tr = (tag, values) => { const e = document.createElement('tr'); e.append(...values.map((v) => cell(tag, v))); return e; };
const totalLine = ({ totals: t }) => (t.seconds == null ? '' : `time ${t.seconds} s; most tabs open at once ${t.maxOpen}; opened ${t.opened}; closed ${t.closed}${t.note ? `; ${t.note}` : ''}`);
function draw(state) {
  last = state;
  $('body').replaceChildren(...state.rows.map((r) => tr('td', COLS.map(([, f]) => f(r)))));
  $('total').textContent = totalLine(state);
  $('start').disabled = state.running;
  $('stop').disabled = !state.running;
}
$('head').append(tr('th', COLS.map(([n]) => n)));

let port;
function connect() {
  port = browser.runtime.connect();
  port.onMessage.addListener(draw);
  port.onDisconnect.addListener(() => { $('total').textContent = 'the add-on background stopped: reload this page. Tabs it had open may still be open.'; });
}
connect();
setInterval(() => { try { port.postMessage({ cmd: 'ping' }); } catch { /* shown by onDisconnect */ } }, 5000);

const ALL = { origins: ['<all_urls>'] };
const checkAccess = async () => { $('access').hidden = await browser.permissions.contains(ALL); };
checkAccess();
browser.permissions.onAdded.addListener(checkAccess);
browser.permissions.onRemoved.addListener(checkAccess);
$('give').addEventListener('click', () => {
  browser.permissions.request(ALL).then((ok) => { $('denied').textContent = ok ? '' : ' Not granted: the test cannot run without it.'; checkAccess(); });
});
$('start').addEventListener('click', () => port.postMessage({ cmd: 'start', urls: $('urls').value.split('\n') }));
$('stop').addEventListener('click', () => port.postMessage({ cmd: 'stop' }));
$('copy').addEventListener('click', async () => {
  const info = await browser.runtime.getBrowserInfo();
  const line = (v) => `| ${v.map((x) => String(x ?? '').replace(/\|/g, '/')).join(' | ')} |`;
  const text = [`barefeed tab test, ${info.name} ${info.version}`, totalLine(last), '', line(COLS.map(([n]) => n)), line(COLS.map(() => '---')),
    ...last.rows.map((r) => line(COLS.map(([, f]) => f(r))))].join('\n');
  $('out').value = text;
  try { await navigator.clipboard.writeText(text); $('copied').textContent = 'copied'; }
  catch { $('out').hidden = false; $('out').select(); $('copied').textContent = 'could not copy: select the text below'; }
});
