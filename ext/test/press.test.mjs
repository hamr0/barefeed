// The two ends of Chrome's offscreen newspaper (lib/paper/press.mjs) against a fake browser, on a made-up clock: a request the
// background does not answer is sent again, a paper is not stored twice, and the background answers only its own page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPress, standIns } from '../lib/paper/press.mjs';
import { isWhole } from '../lib/paper/story.mjs';

// as in follow.test.mjs: time moves 1 ms only when all work due has run
const timed = (name, run) => test(name, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  let done = false;
  const result = run().finally(() => { done = true; });
  result.catch(() => {});
  while (!done) {
    await new Promise(setImmediate);
    if (Date.now() >= 60000) throw new Error('the test did not end within a minute on its clock');
    t.mock.timers.tick(1);
  }
  await result;
});

// the document's end with a background of our making: answer(name, args, n) = { value } | { error } | undefined (no answer)
function document_(answer) {
  const sent = [];
  const stand = standIns({ runtime: { getURL: (p) => p, sendMessage: async (m) => { sent.push(m.name); return answer(m.name, m.args, sent.filter((x) => x === m.name).length); } } });
  return { sent, ...stand };
}

timed('press: a request with no answer is sent again, a few times; an error that was answered is not', async () => {
  const late = document_((name, args, n) => (n < 3 ? undefined : { value: 4 }));
  assert.equal(await late.papers.nextVol(), 4);
  assert.equal(late.sent.length, 3);
  const never = document_(() => undefined);
  await assert.rejects(never.papers.nextVol(), /did not answer "nextVol"/);
  assert.equal(never.sent.length, 6);
  const refused = document_(() => ({ error: { name: 'NoWindow', message: 'NoWindow' } }));
  await assert.rejects(refused.papers.nextVol(), { name: 'NoWindow' });
  assert.equal(refused.sent.length, 1);
});

timed('press: a paper is stored once: the save is sent again only while the next Vol. has not moved', async () => {
  for (const [stored, saves] of [[true, 1], [false, 2]]) {
    let vol = 1;
    const d = document_((name, args, n) => {
      if (name === 'nextVol') return { value: vol };
      if (stored || n > 1) vol = 2;
      return n > 1 ? { value: {} } : undefined;   // the first answer is lost
    });
    await d.papers.save({}, []);
    assert.equal(d.sent.filter((x) => x === 'save').length, saves, stored ? 'stored, answer lost' : 'lost before it was stored');
  }
});

timed('press: a visit goes as data; Stop is told to the background, and a lost visit is then not sent again', async () => {
  let got;
  const ok = document_((name, args) => { got = args; return { value: { reason: '' } }; });
  await ok.checker.visit('https://a.example/', 'tab', { signal: new AbortController().signal, good: isWhole, want: 4 });
  assert.deepEqual(got.slice(1), ['https://a.example/', 'tab', { want: 4, whole: true }]);
  const stop = new AbortController();
  const d = document_((name) => { if (name !== 'visit') return { value: null }; stop.abort(); return undefined; });
  await assert.rejects(d.checker.visit('https://a.example/', 'tab', { signal: stop.signal }), { name: 'Stopped' });
  assert.deepEqual(d.sent, ['visit', 'stopVisit']);
});

// the background's end
function background({ document = false, state = 'done', busy = false } = {}) {
  const log = [];
  const browser = {
    runtime: { getURL: (p) => 'x://' + p, getContexts: async () => (document ? [{}] : []), sendMessage: async (m) => (m.what === 'state' ? { state } : true) },
    offscreen: { createDocument: async () => { log.push('made'); }, closeDocument: async () => { log.push('closed'); } },
    storage: { local: { get: async (k) => ({ [k]: 1 }), set: async (o) => { log.push(['set', Object.keys(o)]); } } },
  };
  const press = createPress({ browser, checker: { sweep: async () => { log.push('sweep'); } }, papers: {}, report: () => {}, busy: () => busy, runner: () => ({ state: async () => { log.push('recovered'); return {}; } }) });
  const ask = (name, args, url = 'x://paper/press.html') => press.answer({ name, args }, { url });
  return { log, press, ask };
}

timed('press: at a start the background sweeps and marks a lost run, unless the printing page is there', async () => {
  const none = background();
  await none.press.ready;
  assert.deepEqual(none.log, ['sweep', 'recovered']);
  const there = background({ document: true });
  await there.press.ready;
  assert.deepEqual(there.log, []);
});

timed('press: only the printing page is answered, only for the names in the table, and only for its own keys', async () => {
  const b = background({ document: true });
  assert.equal(b.ask('nextVol', [], 'x://dashboard/dashboard.html'), undefined);
  for (const name of ['toString', 'remove', 'tabs']) assert.equal(b.ask(name, []), undefined, name);
  assert.deepEqual(await b.ask('read', ['stats']), { value: {} });
  assert.deepEqual(await b.ask('read', ['making']), { value: { making: 1 } });
  await b.ask('write', [{ making: 1, follows: 2 }]);
  assert.deepEqual(b.log, [['set', ['making']]]);
});

timed('press: after a run the leftovers are swept, not while a check runs, and the page is closed; not while a run goes on', async () => {
  for (const [o, want] of [[{}, ['sweep', 'closed']], [{ busy: true }, ['closed']], [{ state: 'running' }, []]]) {
    const b = background({ document: true, ...o });
    await b.press.ready;
    await b.ask('ended', []);
    assert.deepEqual(b.log, want, JSON.stringify(o));
  }
});
