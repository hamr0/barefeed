// The ways into barefeed: the address bar button and the popup's Read (one read path in bg.js, run against a fake browser),
// the popup drawn in headless Chromium with a stubbed one, and the manifest.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runExtPage, skipChromium } from './page.mjs';
import { createPapers } from '../lib/paper/store.mjs';

const EXT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(EXT, p), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const BG = read('bg.js').replace(/^import .*$/gm, '');
const settle = () => new Promise((r) => setTimeout(r, 20));

// `result` = what the injection of dist/barefeed.js answers; a function may throw
function background(result = () => [{ result: undefined }]) {
  const log = { injected: [], failed: [], options: 0 };
  let click, message, command;
  const browser = {
    pageAction: { onClicked: { addListener: (f) => { click = f; } }, setTitle: (o) => log.failed.push(['pageAction', o.tabId, o.title]) },
    commands: { onCommand: { addListener: (f) => { command = f; } } },
    action: { setBadgeText: (o) => log.failed.push(['badge', o.tabId, o.text]), setBadgeBackgroundColor() {}, setTitle: (o) => log.failed.push(['action', o.tabId, o.title]) },
    scripting: { executeScript: async (o) => { if (!o.files) return [{}]; log.injected.push([o.target.tabId, ...o.files]); return result(); } },
    runtime: { onStartup: { addListener() {} }, onConnect: { addListener() {} }, onMessage: { addListener: (f) => { message = f; } }, getURL: (p) => 'moz-extension://abc/' + p, openOptionsPage: async () => { log.options++; } },
    storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} } },
  };
  new Function('browser', 'createChecker', 'createPapers', 'createRunner', 'createLayout', BG)(browser, () => ({ sweep: async () => {} }), createPapers, () => ({}), null);
  return { log, click: async (tab) => { await click(tab); }, command: async (name, tab) => { command(name, tab); await settle(); }, send: async (m, sender) => { await message(m, sender); await settle(); } };
}
const popupSender = { url: 'moz-extension://abc/popup/popup.html' };

test('read: the address bar button and the popup inject the same way, into the tab they were used on', async () => {
  const bg = background();
  await bg.click({ id: 4 });
  await bg.send({ type: 'bf-read', tabId: 9 }, popupSender);
  assert.deepEqual(bg.log.injected, [[4, 'dist/barefeed.js'], [9, 'dist/barefeed.js']]);
  assert.deepEqual(bg.log.failed, []);
});

test("read: Chrome's shortcut reads the tab it was pressed on; another command or no tab does nothing", async () => {
  const bg = background();
  await bg.command('read-page', { id: 5 });
  await bg.command('other', { id: 6 });
  await bg.command('read-page', undefined);
  assert.deepEqual(bg.log.injected, [[5, 'dist/barefeed.js']]);
  assert.deepEqual(bg.log.failed, []);
});

test('read: a page or content script cannot ask for a read', async () => {
  const bg = background();
  await bg.send({ type: 'bf-read', tabId: 9 }, { url: 'https://a.example/', tab: { id: 9, url: 'https://a.example/' } });
  assert.deepEqual(bg.log.injected, []);
});

test('read: a failed one is visible, on the toolbar button and the address bar button: refused, no result, an error result', async () => {
  for (const result of [() => { throw new Error('Missing host permission'); }, () => [], () => undefined, () => [{ error: { message: 'boom' } }]]) {
    for (const how of ['click', 'popup']) {
      const bg = background(result);
      if (how === 'click') await bg.click({ id: 4 }); else await bg.send({ type: 'bf-read', tabId: 4 }, popupSender);
      assert.deepEqual(bg.log.failed.map((f) => f.slice(0, 2)), [['badge', 4], ['action', 4], ['pageAction', 4]], `${result} ${how}`);
      assert.equal(bg.log.failed[0][2], 'N/A');
      assert.match(bg.log.failed[2][2], /^barefeed cannot run on this page: /);
    }
  }
});

test('manifest: 2.0.0, the two buttons, one shortcut without B, no new permission, the popup and font files exist', () => {
  assert.equal(manifest.version, '2.0.0');
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage']);
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.page_action.show_matches, ['http://*/*', 'https://*/*']);
  assert.deepEqual([manifest.action.default_popup, manifest.action.default_area], ['popup/popup.html', 'navbar']);
  assert.deepEqual(Object.keys(manifest.commands), ['_execute_page_action']);
  assert.equal(manifest.commands._execute_page_action.suggested_key.default, 'Alt+Shift+U');
  assert.doesNotMatch(JSON.stringify(manifest) + read('README-preview.md'), /Alt\+Shift\+B/);
  assert.match(manifest.page_action.default_title, /Alt\+Shift\+U/);
  for (const f of [manifest.action.default_popup, manifest.options_ui.page, 'font/Chomsky.otf', 'font/LICENSE.txt']) assert.ok(fs.existsSync(path.join(EXT, f)), f);
  assert.match(read('font/LICENSE.txt'), /SIL OPEN FONT LICENSE Version 1\.1/);
});

test('the old stats and Following pages are gone, and nothing links to them', () => {
  for (const f of ['stats', 'following/following.html', 'following/following.js']) assert.ok(!fs.existsSync(path.join(EXT, f)), f);
  const ours = ['manifest.json', 'bg.js', 'layer/draw.mjs', 'layer/run.mjs', ...['popup', 'dashboard', 'following'].flatMap((d) => fs.readdirSync(path.join(EXT, d)).map((f) => `${d}/${f}`))];
  for (const f of ours) assert.doesNotMatch(read(f), /stats\/|stats\.(html|js)|following\.(html|js)/, f);
  for (const f of ours.filter((f) => f.endsWith('.html'))) {
    for (const [, href] of read(f).matchAll(/(?:href|src)="([^"]+)"/g)) {
      assert.ok(fs.existsSync(path.join(EXT, path.dirname(f), href)), `${f} -> ${href}`);
    }
  }
});

// ---- the popup ----
// The test draws the frames: what popup.js asks for is kept until paint() runs it, so no test waits for the browser to paint.
const FRAMES = `const frames = []; w.requestAnimationFrame = (f) => frames.push(f);
  const paint = () => { let n = 0; while (frames.length && n < 10) { frames.shift()(); n++; } return n; };`;
const popup = ({ url = 'https://a.example/x', probe = 'ok' } = {}, steps = '', opts) => runExtPage('popup/popup.html', `${FRAMES}
  const log = [];
  w.close = () => log.push('close');
  w.browser = {
    tabs: { query: async () => [{ id: 7, url: ${JSON.stringify(url)} }], create: async (o) => { log.push(['tab', o.url.split('/').slice(-2).join('/')]); } },
    scripting: { executeScript: async (o) => { log.push(['probe', o.target.tabId]); ${probe === 'throw' ? "throw new Error('no');" : probe === 'none' ? 'return [];' : probe === 'error' ? "return [{ error: { message: 'no' } }];" : 'return [{ result: true }];'} } },
    runtime: { sendMessage: async (m) => { log.push(m); }, openOptionsPage: async () => { log.push('options'); }, getManifest: () => ({ version: '1.0.0' }) },
  };`, `paint(); const read = d.getElementById('read'); out.disabled = read.disabled; out.focus = d.activeElement.textContent.trim().replace(/\\s+/g, ' ');
  out.rows = text('button, a').map((t) => t.replace(/\\s+/g, ' ')); out.version = text('.version')[0]; out.title = text('h1')[0];
  ${steps}
  out.log = log;`, { width: 260, ...opts });

test('popup: Read first with the focus, then Dashboard; the version from the manifest; it closes after a choice', { skip: skipChromium }, () => {
  const o = popup({}, `read.click(); await tick();`);
  assert.deepEqual([o.title, o.rows, o.version, o.disabled, o.focus], ['Barefeed', ['Read this page', 'Newspaper ›', 'Dashboard ›'], 'v1.0', false, 'Read this page']);
  assert.deepEqual(o.log, [['probe', 7], { type: 'bf-read', tabId: 7 }, 'close']);
  assert.ok(o.wide <= 260, `scroll width ${o.wide}`);
  const d = popup({}, `d.getElementById('dashboard').click(); await tick();`);
  assert.deepEqual(d.log.slice(1), ['options', 'close']);
});

test('popup: Read is greyed out where the page cannot be read, and the keyboard goes to the next row', { skip: skipChromium }, () => {
  for (const at of [{ url: 'about:addons' }, { url: 'file:///x.html' }, { probe: 'throw' }, { probe: 'none' }, { probe: 'error' }]) {
    const o = popup(at, `read.click(); await tick();`);
    assert.deepEqual([o.disabled, o.focus], [true, 'Newspaper ›'], JSON.stringify(at));
    assert.ok(!o.log.some((x) => x.type === 'bf-read'), JSON.stringify(at));
  }
});

test('popup: the keyboard is not pulled back when it has moved on while the page was being asked', { skip: skipChromium }, () => {
  const slow = `w.browser = { tabs: { query: async () => [{ id: 7, url: 'https://a.example/' }] }, scripting: { executeScript: () => new Promise((r) => { w.answer = r; }) }, runtime: { getManifest: () => ({ version: '1.0.0' }) } };`;
  const o = runExtPage('popup/popup.html', FRAMES + slow, `const dash = d.getElementById('dashboard'); dash.focus(); w.answer([{ result: true }]); await tick(); paint(); out.kept = d.activeElement === dash; out.disabled = d.getElementById('read').disabled;`);
  assert.deepEqual([o.kept, o.disabled], [true, false]);
});

test('popup: a focus() Firefox ignores because the popup is not laid out yet is tried again', { skip: skipChromium }, () => {
  const late = runExtPage('popup/popup.html', `${FRAMES} let ignored = 0; const real = w.HTMLElement.prototype.focus; w.HTMLElement.prototype.focus = function () { if (ignored < 3) { ignored++; return; } real.call(this); };
    w.browser = { tabs: { query: async () => [{ id: 7, url: 'https://a.example/' }] }, scripting: { executeScript: async () => [{ result: true }] }, runtime: { getManifest: () => ({ version: '1.0.0' }) } };`,
    `out.before = [d.activeElement.id, frames.length]; out.painted = paint(); out.focused = d.activeElement.id; out.asked = frames.length;`);
  // the first try and two frames are ignored, the third frame takes, and no other is asked for
  assert.deepEqual([late.before, late.painted, late.focused, late.asked], [['', 1], 3, 'read', 0]);
});

test('popup: the Newspaper row opens the paper page, which shows the latest paper', { skip: skipChromium }, () => {
  const o = popup({}, `d.querySelector('a.row').click(); await tick();`);
  assert.deepEqual(o.log.slice(1), [['tab', 'paper/paper.html'], 'close']);
});
