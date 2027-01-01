// The hidden-tab check against a list whose headlines arrive late. Until they do, a row's only words are the site its story is
// on, which is no text of a post: the reading is not good, and the page is read again. Real headless Firefox, the tab hidden;
// check.mjs runs here and its calls into the tab are made in that page. Real time: the checker's own waits, about 10 s.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createChecker, TIMES } from '../lib/follow/check.mjs';
import { runInFirefox, skipFirefox } from './page.mjs';

const EXT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://links.test/c/harbour';
const lit = (v) => JSON.stringify(v).replace(/</g, '\\u003c');

const row = (i) => `<div class="cell"><article class="post"><div class="title"></div>
  <div><a href="https://paper${i}.example/2026/story-${i}"><i>paper${i}.example</i></a></div>
  <div><a href="https://paper${i}.example/2026/story-${i}"><img src="data:," width="120" height="90" alt=""></a></div>
  <div><a href="/u/writer${i}"><span>writer${i}</span></a></div>
  <div><a href="/post/55${i}">${i + 2} Comments</a></div></article></div>`;
const page = `<!doctype html><title>Harbour</title><body><main><div id="list">${Array.from({ length: 8 }, (_, i) => row(i)).join('')}</div></main>
<script>window.headlines = () => document.querySelectorAll('.title').forEach((t, i) => { t.innerHTML = '<h2><a href="/post/55' + i + '">A headline about the harbour and its tides, story ' + i + '</a></h2>'; });</script></body>`;

// the calls check.mjs makes, against the one hidden page. late = ms until the headlines come (0 = there from the start)
async function visit(late) {
  execFileSync('node', [path.join(EXT, 'build.mjs')], { stdio: 'ignore' });
  const built = fs.readFileSync(path.join(EXT, 'dist', 'barefeed.js'), 'utf8');
  return runInFirefox(page, async (tab) => {
    await tab.front();
    const seen = { hidden: await tab.value('document.visibilityState'), readings: 0 };
    const browser = {
      tabs: { create: async () => ({ id: 1 }), update: async () => {}, get: async () => ({ id: 1, status: 'complete', url: BASE }), remove: async () => {} },
      scripting: {
        async executeScript({ files, func, args = [] }) {
          if (func?.name === 'startReading') seen.readings++;
          const result = await tab.value(files ? `((0, eval)(${lit(built)}), null)` : `(${func})(...${lit(args)})`);
          return [{ result }];
        },
      },
    };
    await tab.value(late ? `(setTimeout(headlines, ${late}), null)` : 'headlines()');
    const { reason, got } = await createChecker(browser, { ...TIMES, poll: 100 }).visit(BASE, 'tab', {});
    return { ...seen, reason, texts: (got?.list || []).map((p) => p.text) };
  }, { base: BASE });
}
const headlined = (texts) => texts.filter((t) => /A headline about the harbour/.test(t)).length;

test('headlines 3 s late: the hidden tab is read until they are there', { skip: skipFirefox }, async () => {
  const r = await visit(3000);
  assert.deepEqual([r.hidden, r.reason, headlined(r.texts)], ['hidden', '', 8], JSON.stringify(r.texts.slice(0, 2)));
  assert.ok(r.readings > 1, `${r.readings} readings`);
});

test('link posts with their headlines are accepted at the first reading', { skip: skipFirefox }, async () => {
  const r = await visit(0);
  assert.deepEqual([r.reason, headlined(r.texts), r.readings], ['', 8, 1]);
});
