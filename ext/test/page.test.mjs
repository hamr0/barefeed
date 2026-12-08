import test from 'node:test';
import assert from 'node:assert/strict';
import { runInPage, skipChromium } from './page.mjs';

// Regression: the read used to run while the HTML was still parsing, so remote pictures were unloaded (rendered as one line
// of alt text) and the same saved page gave different picture counts run to run. It must run after every picture settled.
test('runInPage reads after load: pictures are laid out at their real size', { skip: skipChromium }, () => {
  const svg = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"/>');
  const r = runInPage(`<!doctype html><body><img id="a" alt="x" src="${svg}"></body>`, `({ state: document.readyState, h: Math.round(document.getElementById('a').getBoundingClientRect().height), done: document.getElementById('a').complete })`);
  assert.equal(r.state, 'complete');
  assert.equal(r.done, true);
  assert.equal(r.h, 200);
});
