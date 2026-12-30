// Chrome only in use: its background is a service worker with no document, so the newspaper is made in an offscreen document
// (paper/press.html), by the same runner as in Firefox. Both ends of that are here. The background keeps everything that needs
// the extension's APIs and answers the names in one table; the document gets stand-ins that ask for them by name. Chrome stops
// an idle background at will, so a request that gets no answer is sent again.
import { isWhole } from './story.mjs';

const PRESS = 'paper/press.html';
const TRIES = 6, AGAIN = 500;   // a request the background does not answer: how often it is sent, and how far apart

// ---- the background's end ----
// runner() makes a runner here, for when there is no document: it says how the last run stands and marks one that was cut
// short. busy() = a check behind + is running, whose tab a sweep would close.
export function createPress({ browser, checker, papers, report, runner, busy }) {
  const exists = async () => (await browser.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0;
  const tell = (what, more) => browser.runtime.sendMessage({ type: 'bf-press', what, ...more });
  // one at a time: the document is never closed while a start is on its way to it
  let turn = Promise.resolve();
  const inTurn = (job) => { const run = turn.then(job); turn = run.catch(() => {}); return run; };
  const visits = new Map();   // id -> AbortController
  const table = {
    read: async (key) => (key === 'making' || key === 'follows' ? browser.storage.local.get(key) : {}),
    write: ({ making }) => browser.storage.local.set({ making }),
    contains: (what) => browser.permissions.contains(what),
    window: (id) => browser.windows.get(id),
    windows: (what) => browser.windows.getAll(what),
    visit: async (id, url, way, { whole, ...options }) => {
      const stop = new AbortController();
      visits.set(id, stop);
      try { return await checker.visit(url, way, { ...options, good: whole ? isWhole : undefined, signal: stop.signal }); } finally { visits.delete(id); }
    },
    stopVisit: (id) => visits.get(id)?.abort(),
    printed: (posts) => papers.printed(posts),
    nextVol: () => papers.nextVol(),
    save: (paper, stories) => papers.save(paper, stories),
    report: (was, reason) => report(was, reason),
    beat: () => {},   // being asked is what keeps the background from being stopped as idle
    // after every run: the tabs a stopped background may have left, then the document
    ended: () => inTurn(async () => {
      if ((await tell('state'))?.state === 'running') return;
      if (!busy()) await checker.sweep();
      await browser.offscreen.closeDocument();
    }),
  };
  // at a start of the background: nothing of a run is touched while its document is there
  const ready = inTurn(async () => {
    if (await exists()) return;
    await checker.sweep();
    await runner().state();
  }).catch((e) => console.warn('barefeed: leftovers not closed', e));

  return {
    ready,
    // a message from the document, and from nowhere else
    answer({ name, args }, sender) {
      if (sender.url !== browser.runtime.getURL(PRESS) || !Object.hasOwn(table, name)) return undefined;
      return Promise.resolve().then(() => table[name](...args)).then((value) => ({ value }), (e) => ({ error: { name: e.name, message: e.message } }));
    },
    start: ({ pages, windowId }) => inTurn(async () => {
      if (!(await exists())) await browser.offscreen.createDocument({ url: PRESS, reasons: ['BLOBS'], justification: 'Sets the pages of the newspaper, which needs a document to measure text and pictures in.' });
      return tell('start', { pages, windowId });
    }),
    stop: async () => { if (await exists()) await tell('stop'); },
    state: async () => ((await exists()) && (await tell('state').catch(() => null))) || runner().state(),
  };
}

// ---- the document's end: what createRunner is given, each call a request to the background ----
export function standIns(browser) {
  // instead() is asked before a request is sent again: it may give the answer itself, or end the matter by throwing
  async function ask(name, args, instead) {
    for (let sent = 1; ; sent++) {
      const got = await browser.runtime.sendMessage({ type: 'bf-ask', name, args }).catch(() => null);
      if (got?.error) throw Object.assign(new Error(got.error.message), { name: got.error.name });
      if (got) return got.value;
      if (sent >= TRIES) throw new Error(`barefeed: the background did not answer "${name}"`);
      await new Promise((ok) => setTimeout(ok, AGAIN));
      const done = await instead?.();
      if (done) return done.value;
    }
  }
  const stopped = () => Object.assign(new Error('Stopped'), { name: 'Stopped' });
  let visits = 0;
  return {
    browser: {
      storage: { local: { get: (key) => ask('read', [key]), set: (what) => ask('write', [what]) } },
      permissions: { contains: (what) => ask('contains', [what]) },
      windows: { get: (id) => ask('window', [id]), getAll: (what) => ask('windows', [what]) },
      runtime: { getURL: (p) => browser.runtime.getURL(p), getPlatformInfo: () => ask('beat', []).catch(() => {}) },
    },
    checker: {
      async visit(url, way, { signal, good, ...options }) {
        if (signal.aborted) throw stopped();
        const id = `${Date.now()}-${++visits}`;
        const stop = () => ask('stopVisit', [id]).catch(() => {});
        signal.addEventListener('abort', stop, { once: true });
        try {
          return await ask('visit', [id, url, way, { ...options, whole: good === isWhole }], () => { if (signal.aborted) throw stopped(); });
        } finally { signal.removeEventListener('abort', stop); }
      },
    },
    papers: {
      printed: (posts) => ask('printed', [posts]),
      nextVol: () => ask('nextVol', []),
      // a paper must not be stored twice: sent again only when the next Vol. is still the one it was
      async save(paper, stories) {
        const vol = await ask('nextVol', []);
        return ask('save', [paper, stories], async () => ((await ask('nextVol', [])) > vol ? { value: undefined } : null));
      },
    },
    report: (was, reason) => ask('report', [was, reason]),
    ended: () => ask('ended', []),
  };
}
